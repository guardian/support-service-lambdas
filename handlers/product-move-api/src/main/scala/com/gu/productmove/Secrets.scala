package com.gu.productmove

import com.gu.productmove.GuStageLive.Stage
import software.amazon.awssdk.auth.credentials.{
  AwsCredentialsProvider,
  AwsCredentialsProviderChain,
  EnvironmentVariableCredentialsProvider,
  ProfileCredentialsProvider,
}
import software.amazon.awssdk.regions.Region
import software.amazon.awssdk.services.secretsmanager.*
import software.amazon.awssdk.services.secretsmanager.model.GetSecretValueRequest
import upickle.default.*
import upickle.implicits.key
import zio.{RIO, Task, ULayer, ZIO, ZLayer}

import scala.util.{Failure, Success, Try}

/*
  In Secrets Store we have the following JSON objects:

  ${Stage}/InvoicingApi
  {
      "InvoicingApiUrl":"REMOVED",
      "InvoicingApiKey":"REMOVED"
  }

  ${Stage}/Zuora-OAuth/SupportServiceLambdas
  {
      "clientId":"REMOVED",
      "clientSecret":"REMOVED"
  }

  ${Stage}/Salesforce/User/SupportServiceLambdas
  {
      "url":
      "client_id":
      "client_secret":
      "username":
      "password":
      "token":
  }
 */

case class InvoicingAPISecrets(InvoicingApiUrl: String, InvoicingApiKey: String)
case class ZuoraOAuthCredentials(clientId: String, clientSecret: String)
case class SalesforceSSLSecrets(
    url: String,
    @key("client_id") clientId: String,
    @key("client_secret") clientSecret: String,
    username: String,
    @key("password") loginPassphrase: String,
    token: String,
)

object SalesforceSSLSecrets {
  given Reader[SalesforceSSLSecrets] = macroR
}

trait Secrets {
  def getInvoicingAPISecrets: Task[InvoicingAPISecrets]
  def getZuoraOAuthCredentials: Task[ZuoraOAuthCredentials]
  def getSalesforceSSLSecrets: Task[SalesforceSSLSecrets]
}

class SecretsLive(secretsClient: SecretsManagerClient, stage: Stage) extends Secrets {

  implicit val reader1: Reader[InvoicingAPISecrets] = macroRW
  implicit val reader2: Reader[ZuoraOAuthCredentials] = macroRW

  def getJSONString(secretId: String): String = {
    secretsClient.getSecretValue(GetSecretValueRequest.builder().secretId(secretId).build()).secretString()
  }

  def parseInvoicingAPISecretsJSONString(str: String): Task[InvoicingAPISecrets] = {
    Try(read[InvoicingAPISecrets](str)) match {
      case Success(x) => ZIO.succeed(x)
      case Failure(s) => ZIO.fail(new Throwable(s"Failure while parsing json string: ${s}"))
    }
  }

  def parseSalesforceSSLSecretsJSONString(str: String): Task[SalesforceSSLSecrets] = {
    Try(read[SalesforceSSLSecrets](str)) match {
      case Success(x) => ZIO.succeed(x)
      case Failure(s) => ZIO.fail(new Throwable(s"Failure while parsing json string: ${s}"))
    }
  }

  def getInvoicingAPISecrets: Task[InvoicingAPISecrets] = {
    val secretId: String = s"$stage/InvoicingApi"
    val secretJsonString = getJSONString(secretId)
    parseInvoicingAPISecretsJSONString(secretJsonString)
  }

  def getZuoraOAuthCredentials: Task[ZuoraOAuthCredentials] = {
    val secretId = s"$stage/Zuora-OAuth/SupportServiceLambdas"
    ZIO.attemptBlocking(getJSONString(secretId)).flatMap { json =>
      ZIO
        .attempt(read[ZuoraOAuthCredentials](json))
        .orElseFail(new IllegalStateException(s"Invalid Zuora OAuth configuration in $secretId"))
    }
  }

  def getSalesforceSSLSecrets: Task[SalesforceSSLSecrets] = {
    val secretId: String = s"$stage/Salesforce/User/SupportServiceLambdas"
    val secretJsonString = getJSONString(secretId)
    parseSalesforceSSLSecretsJSONString(secretJsonString)
  }

}

object SecretsLive {

  val layer: ZLayer[AwsCredentialsProvider & Stage, Throwable, Secrets] =
    ZLayer.scoped {
      for {
        creds <- ZIO.service[AwsCredentialsProvider]
        stage <- ZIO.service[Stage]
        secretsClient <- ZIO.fromAutoCloseable(ZIO.attempt(client(creds)))
      } yield SecretsLive(secretsClient, stage)
    }

  private def client(creds: AwsCredentialsProvider): SecretsManagerClient =
    SecretsManagerClient
      .builder()
      .region(Region.EU_WEST_1)
      .credentialsProvider(creds)
      .build()

}
