package com.gu.sf_emails_to_s3_exporter

import com.gu.sf_emails_to_s3_exporter.ConfirmationWriteBackToSF.{EmailMessageToUpdate, EmailMessagesToUpdate}
import com.gu.sf_emails_to_s3_exporter.Handler.safely
import com.typesafe.scalalogging.LazyLogging
import io.circe.generic.auto._
import io.circe.parser.decode
import io.circe.syntax.EncoderOps
import io.circe.{Decoder, Error}
import scalaj.http.{Http, HttpOptions}

object SFConnector extends LazyLogging {

  val salesforceApiVersion = "54.0"

  case class SfAuthDetails(accessToken: String, instanceUrl: String)

  implicit val sfAuthDetailsDecoder: Decoder[SfAuthDetails] =
    Decoder.forProduct2("access_token", "instance_url")(SfAuthDetails.apply)

  def getRecordsFromSF[A: Decoder](
      sfAuthDetails: SfAuthDetails,
      sfApiVersion: String,
      query: String,
      batchSize: Integer,
  ): Either[Error, A] = {
    logger.info("Getting records from sf...")

    val responseBody = Http(s"${sfAuthDetails.instanceUrl}/services/data/$sfApiVersion/query/")
      .param("q", query)
      .option(HttpOptions.readTimeout(30000))
      .header("Authorization", s"Bearer ${sfAuthDetails.accessToken}")
      .header("Sforce-Query-Options", s"batchSize=$batchSize")
      .method("GET")
      .asString
      .body

    decode[A](responseBody)
  }

  def writebackSuccessesToSf(
      sfAuthDetails: SfAuthDetails,
      successIds: Seq[String],
  ): Either[Error, Seq[WritebackToSFResponse.WritebackResponse]] = {
    logger.info("Writing successes back to Salesforce...")

    doSfCompositeRequest(
      sfAuthDetails,
      EmailMessagesToUpdate(
        false,
        successIds.map(sfEmailId => EmailMessageToUpdate(sfEmailId)),
      ).asJson.toString(),
      "PATCH",
    ) match {
      case Left(ex) => {
        logger.error(ex.toString)
        Left(ex)
      }
      case Right(value) => {
        Right(value)
      }
    }
  }

  def auth(salesforceConfig: SalesforceConfig): Either[CustomFailure, String] = {
    logger.info("Authenticating with Salesforce...")

    safely(
      Http(s"${salesforceConfig.authUrl}/services/oauth2/token")
        .postForm(authParameters(salesforceConfig))
        .asString
        .body,
    )
  }

  private[sf_emails_to_s3_exporter] def authParameters(
      salesforceConfig: SalesforceConfig,
  ): Seq[(String, String)] =
    Seq(
      "grant_type" -> "client_credentials",
      "client_id" -> salesforceConfig.clientId,
      "client_secret" -> salesforceConfig.clientSecret,
    )

  def deleteQueueItemsInSf(
      sfAuthDetails: SfAuthDetails,
      recordIds: Seq[String],
  ): Either[Error, Seq[WritebackToSFResponse.WritebackResponse]] = {
    logger.info("Deleting async process records from sf...")

    val responseBody = Http(s"${sfAuthDetails.instanceUrl}/services/data/v$salesforceApiVersion/composite/sobjects")
      .param("ids", recordIds.mkString(","))
      .param("allOrNone", "false")
      .option(HttpOptions.readTimeout(30000))
      .header("Authorization", s"Bearer ${sfAuthDetails.accessToken}")
      .method("DELETE")
      .asString
      .body

    decode[Seq[WritebackToSFResponse.WritebackResponse]](responseBody)
  }

  def doSfCompositeRequest(
      sfAuthDetails: SfAuthDetails,
      jsonBody: String,
      requestType: String,
  ): Either[Error, Seq[WritebackToSFResponse.WritebackResponse]] = {

    val responseBody = Http(s"${sfAuthDetails.instanceUrl}/services/data/v$salesforceApiVersion/composite/sobjects")
      .header("Authorization", s"Bearer ${sfAuthDetails.accessToken}")
      .option(HttpOptions.readTimeout(30000))
      .header("Content-Type", "application/json")
      .put(jsonBody)
      .method(requestType)
      .asString
      .body

    decode[Seq[WritebackToSFResponse.WritebackResponse]](responseBody)
  }

}
