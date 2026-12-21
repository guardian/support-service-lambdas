package com.gu.autoCancel

import com.amazonaws.services.lambda.runtime.events.SQSEvent
import com.amazonaws.services.lambda.runtime.{Context, RequestHandler}
import com.gu.effects.{GetFromS3, GetFromSecretsManager, Http, RawEffects}
import com.gu.util.Logging
import com.gu.util.TypeConvert._
import com.gu.util.apigateway.ApiGatewayResponse.unauthorized
import com.gu.util.apigateway.Auth
import com.gu.util.apigateway.Auth.TrustedApiConfig
import com.gu.util.config.{LoadConfigModule, Stage}
import com.gu.util.email.{EmailSendSteps, EmailSender}
import com.gu.util.reader.Types._
import com.gu.util.resthttp.RestRequestMaker.Requests
import com.gu.util.resthttp.Types.{ClientFailableOp, ClientSuccess}
import com.gu.util.zuora._
import okhttp3.{Request, Response}
import play.api.libs.json.{Json, Reads}

import java.time.LocalDate
import scala.jdk.CollectionConverters._
import scala.util.{Failure, Success, Try}

/** Represents the message format from ApiGatewayToSqs */
case class ApiGatewayToSqsMessage(
    queryStringParameters: Option[Map[String, String]],
    body: String,
    authenticatedByApiGateway: Option[Boolean],
)

object ApiGatewayToSqsMessage {
  implicit val reads: Reads[ApiGatewayToSqsMessage] = Json.reads[ApiGatewayToSqsMessage]
}

/** Processes auto-cancel requests from SQS. Triggered by an EventSourceMapping with maxConcurrency: 5 to avoid Zuora
  * rate limits.
  *
  * Messages received during the cutover can also carry a legacy query token that still needs to be checked.
  */
class AutoCancelSqsHandler(
    trustedConfig: => TrustedApiConfig,
    tokenProvider: => GetAccessToken,
    emailService: => EmailSender,
    eventPublisher: => CancellationEventPublisher,
    dateProvider: Today,
    response: Request => Response,
    stage: Stage,
) extends RequestHandler[SQSEvent, Unit]
    with Logging {

  // main entry point from AWS lambda
  override def handleRequest(event: SQSEvent, context: Context): Unit = {
    val records = event.getRecords.asScala.toList
    logger.info(s"Processing ${records.size} SQS message(s)")

    lazy val requests = ZuoraRestRequestMaker
      .authenticated(response, stage.value, getAccessToken)
      .toApiGatewayOp("authenticate with Zuora")

    val results = records.map(record =>
      for {
        callout <- parseRecord(record)
        result <- Try(processCallout(callout, requests))
        _ <- result.toTry(())
      } yield (),
    )
    val failures = results.collect { case Failure(error) => error }
    if (failures.nonEmpty) {
      logger.error(s"${failures.size} message(s) failed to process")
      // Throw exception to trigger retry/DLQ
      throw new RuntimeException(s"Failed to process ${failures.size} message(s): ${failures.mkString(", ")}")
    }

    logger.info(s"Successfully processed ${records.size} message(s)")
  }

  private def parseRecord(record: SQSEvent.SQSMessage): Try[AutoCancelCallout] = {
    logger.info(s"Processing auto-cancel message ${record.getMessageId}")
    for {
      message <- Try(Json.parse(record.getBody).as[ApiGatewayToSqsMessage])
      _ <- authenticate(message)
      callout <- Try(Json.parse(message.body).as[AutoCancelCallout])
      _ = logger.info(
        s"Auto-cancel message ${record.getMessageId} for account ${callout.accountId}, invoice ${callout.invoiceId}",
      )
    } yield callout
  }

  private def authenticate(message: ApiGatewayToSqsMessage): Try[Unit] =
    message.authenticatedByApiGateway match {
      case Some(true) =>
        logger.info("Authenticated auto-cancel message via API Gateway")
        Success(())
      case Some(false) => Failure(new RuntimeException("API Gateway did not authenticate the auto-cancel message"))
      case None =>
        for {
          token <- message.queryStringParameters
            .flatMap(_.get("apiToken"))
            .filter(_.nonEmpty)
            .toRight(new RuntimeException("Missing legacy auto-cancel token"))
            .toTry
          _ <- Auth
            .credentialsAreValid(trustedApiConfig, Auth.RequestAuth(Some(token)))
            .toApiGatewayContinueProcessing(unauthorized)
            .withLogging("authentication")
            .toTry(())
        } yield ()
    }

  def this() = this(
    LoadConfigModule(RawEffects.stage, GetFromS3.fetchString).load[TrustedApiConfig].fold(throw _, identity),
    ZuoraGetAccessToken(RawEffects.stage, GetFromSecretsManager.fetchString, RawEffects.response),
    EmailSendSteps(),
    CancellationEventPublisher(RawEffects.stage),
    TodayLive,
    Http.responseWithTimeout(120),
    RawEffects.stage,
  )

  private lazy val trustedApiConfig = trustedConfig
  private lazy val getAccessToken = tokenProvider
  private lazy val emailSender = emailService
  private lazy val cancellationEventPublisher = eventPublisher

  private[autoCancel] def combinedResult(results: ClientFailableOp[Unit]*): ClientFailableOp[Unit] =
    results.find(_.isFailure).getOrElse(ClientSuccess(()))

  private def processCallout(
      callout: AutoCancelCallout,
      authenticatedRequests: => ApiGatewayOp[Requests],
  ): ApiGatewayOp[Unit] = {
    val processingDate = dateProvider.today
    for {
      autoCancelRequests <- check(callout, processingDate, authenticatedRequests)
      requests <- authenticatedRequests
      cancellations <- AutoCancel(requests)(autoCancelRequests, callout.invoiceId, processingDate)
        .toApiGatewayOp("AutoCancel failed")
      emailResult = ZuoraEmailSteps(requests, emailSender).sendCancellationEmail(callout)
      busResult = cancellationEventPublisher.publish(cancellations, callout.invoiceId)
      balanceResult = InvoiceBalancing(requests).balance(cancellations)
      _ <- combinedResult(emailResult, busResult, balanceResult).toApiGatewayOp("AutoCancel failed")
    } yield ()
  }

  private def check(
      callout: AutoCancelCallout,
      processingDate: LocalDate,
      authenticatedRequests: => ApiGatewayOp[Requests],
  ): ApiGatewayOp[List[AutoCancel.AutoCancelRequest]] =
    for {
      _ <- AutoCancelInputFilter(callout).withLogging("filter on auto pay")
      requests <- authenticatedRequests
      autoCancelRequests <- AutoCancelDataCollectionFilter(requests)(callout, processingDate).withLogging(
        s"auto-cancellation requests for ${callout.accountId}",
      )
    } yield autoCancelRequests
}

trait Today {
  def today: LocalDate
}

object TodayLive extends Today {
  override def today: LocalDate = RawEffects.now().toLocalDate
}
