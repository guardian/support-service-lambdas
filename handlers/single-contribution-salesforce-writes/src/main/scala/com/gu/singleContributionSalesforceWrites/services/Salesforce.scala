package com.gu.singleContributionSalesforceWrites.services

import com.gu.singleContributionSalesforceWrites.handlers.PaymentApiMessageDetail
import com.gu.singleContributionSalesforceWrites.models._
import com.gu.util.Logging
import io.circe.Decoder
import io.circe.generic.auto.exportEncoder
import io.circe.generic.semiauto.deriveDecoder
import io.circe.syntax.EncoderOps
import okhttp3.{FormBody, MediaType, OkHttpClient, Request, RequestBody}

import java.util.concurrent.TimeUnit
import scala.util.{Failure, Success, Using}

case class CreateSingleContributionRecordRequestData(
    Amount__c: Double,
    Country_Code__c: String,
    Country_Subdivision_Code__c: Option[String],
    Currency__c: String,
    Email__c: String,
    Identity_ID__c: Option[String],
    Payment_Date__c: String,
    Payment_ID__c: Option[String],
    Payment_Provider__c: String,
    Payment_Status__c: String,
    Postal_Code__c: Option[String],
)

case class CreateSingleContributionRecordResponseData(
    id: String,
    success: Boolean,
    created: Boolean,
    errors: List[String],
)

object Salesforce {
  private val jsonMediaType = MediaType.parse("application/json")

  def getServiceUrl(stage: String): String = {
    stage match {
      case "PROD" => "https://gnmtouchpoint.my.salesforce.com"
      case _ => "https://gnmtouchpoint--dev1.sandbox.my.salesforce.com"
    }
  }

  implicit val createSingleContributionRecordResponseDataDecoder: Decoder[CreateSingleContributionRecordResponseData] =
    deriveDecoder[CreateSingleContributionRecordResponseData]

  def createSingleContributionRecord(
      stage: String,
      accessToken: String,
      messageBodyDetail: PaymentApiMessageDetail,
  ): Either[HandlerError, Unit] = {
    val endpoint = getEndpoint(stage, messageBodyDetail.contributionId)
    val contribution = getContribution(messageBodyDetail)
    makeHttpRequest(endpoint, accessToken, contribution).map(_ => ())
  }

  private def getEndpoint(stage: String, contributionId: String): String = {
    val domain = Salesforce.getServiceUrl(stage)
    val path = s"/services/data/v57.0/sobjects/Single_Contribution__c/Contribution_ID__c/${contributionId}"
    s"$domain$path"
  }

  private def getContribution(
      messageBodyDetail: PaymentApiMessageDetail,
  ): CreateSingleContributionRecordRequestData = {
    val paymentId = messageBodyDetail.paymentProvider match {
      case "PAYPAL" => messageBodyDetail.paypalTransactionId
      case _ => Some(messageBodyDetail.paymentId)
    }

    CreateSingleContributionRecordRequestData(
      Amount__c = messageBodyDetail.amount,
      Country_Code__c = messageBodyDetail.country,
      Country_Subdivision_Code__c = messageBodyDetail.state,
      Currency__c = messageBodyDetail.currency,
      Email__c = messageBodyDetail.email,
      Identity_ID__c = messageBodyDetail.identityId,
      Payment_Date__c = messageBodyDetail.eventTimeStamp,
      Payment_ID__c = paymentId,
      Payment_Provider__c = messageBodyDetail.paymentProvider,
      Payment_Status__c = "Paid",
      Postal_Code__c = messageBodyDetail.postalCode,
    )
  }

  private[services] def makeHttpRequest(
      endpoint: String,
      accessToken: String,
      contribution: CreateSingleContributionRecordRequestData,
  ): Either[HandlerError, CreateSingleContributionRecordResponseData] =
    SalesforceHttp.execute[CreateSingleContributionRecordResponseData](
      new Request.Builder()
        .url(endpoint)
        .header("Authorization", s"Bearer $accessToken")
        .patch(RequestBody.create(contribution.asJson.noSpaces, jsonMediaType))
        .build(),
      "Record successfully created / updated in Salesforce",
    )
}

object SalesforceCredentials {

  case class GetAccessTokenResponseData(
      accessToken: String,
      instanceUrl: String,
      id: String,
      tokenType: String,
      issuedAt: String,
      signature: String,
  )

  case class SalesforceConnectedApp(
      clientId: String,
      clientSecret: String,
  )

  implicit val salesforceConnectedAppDecoder: Decoder[SalesforceConnectedApp] =
    Decoder.forProduct2("client_id", "client_secret")(SalesforceConnectedApp.apply)
  implicit val getAccessTokenResponseDataDecoder: Decoder[GetAccessTokenResponseData] =
    Decoder.forProduct6("access_token", "instance_url", "id", "token_type", "issued_at", "signature")(
      GetAccessTokenResponseData.apply,
    )

  def getAccessToken(stage: String): Either[HandlerError, String] = {
    for {
      authCredentials <- getAuthCredentials(stage)
      endpoint = getEndpoint(stage)
      response <- makeHttpRequest(endpoint, authCredentials)
    } yield response.accessToken
  }

  private def getAuthCredentials(stage: String): Either[HandlerError, SalesforceConnectedApp] = {
    SecretsManager.getSecretValue[SalesforceConnectedApp](
      s"${stage}/Salesforce/ConnectedApp/SingleContributionSalesforceWrites",
    )
  }

  private[services] def getEndpoint(stage: String): String =
    s"${Salesforce.getServiceUrl(stage)}/services/oauth2/token"

  private[services] def getPostForm(authCredentials: SalesforceConnectedApp): Seq[(String, String)] =
    Seq(
      "grant_type" -> "client_credentials",
      "client_id" -> authCredentials.clientId,
      "client_secret" -> authCredentials.clientSecret,
    )

  private[services] def makeHttpRequest(
      endpoint: String,
      authCredentials: SalesforceConnectedApp,
  ): Either[HandlerError, GetAccessTokenResponseData] = {
    val form = getPostForm(authCredentials)
      .foldLeft(new FormBody.Builder()) { case (builder, (name, value)) => builder.add(name, value) }
      .build()

    SalesforceHttp.execute[GetAccessTokenResponseData](
      new Request.Builder().url(endpoint).post(form).build(),
      "Auth access token successfully retrieved from Salesforce",
    )
  }
}

private object SalesforceHttp extends Logging {
  private val client = new OkHttpClient.Builder()
    .connectTimeout(1, TimeUnit.SECONDS)
    .readTimeout(5, TimeUnit.SECONDS)
    .writeTimeout(0, TimeUnit.SECONDS)
    .followRedirects(false)
    .retryOnConnectionFailure(false)
    .build()

  def execute[A: Decoder](request: => Request, successMessage: String): Either[HandlerError, A] = {
    Using(client.newCall(request).execute()) { response =>
      val body = Option(response.body).fold("")(_.string())
      if (response.isSuccessful) {
        JsonDecoder.decodeJson[A](body).map { decoded =>
          logger.info(successMessage)
          decoded
        }
      } else {
        Left(HttpRequestError(body))
      }
    } match {
      case Success(result) => result
      case Failure(exception) => Left(HttpRequestError(exception.getMessage))
    }
  }
}
