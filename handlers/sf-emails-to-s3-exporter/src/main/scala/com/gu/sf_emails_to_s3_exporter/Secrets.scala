package com.gu.sf_emails_to_s3_exporter

import software.amazon.awssdk.services.secretsmanager._
import software.amazon.awssdk.services.secretsmanager.model.GetSecretValueRequest
import upickle.default._
import scala.util.Try

/*
  In Secrets Store we have the following JSON object:

  ${Stage}/Salesforce/ConnectedApp/${AppName}
  {
      "authUrl"     : "REMOVED"
      "clientId"    : "REMOVED"
      "clientSecret": "REMOVED"
  }
 */

case class SalesforceConnectedAppSecrets(authUrl: String, clientId: String, clientSecret: String)

object Secrets {

  implicit val connectedAppSecretsReader: Reader[SalesforceConnectedAppSecrets] = macroRW

  private lazy val secretsClient = SecretsManagerClient.create()

  val stageToConnectedApp: Map[String, String] = Map(
    "CODE" -> "SFEmailsToS3",
    "PROD" -> "SFEmailsToS3",
  )

  def salesforceConnectedAppSecretsId(stage: String, connectedApp: String) =
    s"${stage}/Salesforce/ConnectedApp/${connectedApp}"

  def getJSONString(secretId: String): String = {
    secretsClient.getSecretValue(GetSecretValueRequest.builder().secretId(secretId).build()).secretString()
  }

  lazy val stage: Option[String] = sys.env.get("Stage")

  def getSalesforceConnectedAppSecrets: Option[SalesforceConnectedAppSecrets] = {
    for {
      stg <- stage
      connectedApp <- stageToConnectedApp.get(stg)
      secretId = salesforceConnectedAppSecretsId(stg, connectedApp)
      secretJsonString = getJSONString(secretId)
      secrets <- Try(read[SalesforceConnectedAppSecrets](secretJsonString)).toOption
    } yield secrets
  }
}
