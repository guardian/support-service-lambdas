package com.gu.soft_opt_in_consent_setter.models

import com.gu.salesforce.{SFAuthConfig, SalesforceClientCredentials}
import upickle.default.read

import scala.util.Try

sealed trait SalesforceCredentials

object SalesforceCredentials {
  final case class ClientCredentials(config: SalesforceClientCredentials) extends SalesforceCredentials
  final case class UsernamePassword(config: SFAuthConfig) extends SalesforceCredentials

  private val codeSecret = Secrets.salesforceStageSecretsId("CODE", "SoftOptInConsentSetter")
  private val codeAuthUrl = "https://gnmtouchpoint--dev1.sandbox.my.salesforce.com"

  def load(stage: String, secrets: Secrets): Either[String, SalesforceCredentials] = {
    if (stage == "CODE") {
      for {
        app <- Try(
          read[SalesforceConnectedAppSecrets](secrets.getJSONString(codeSecret))(Secrets.reader1),
        ).toEither.left
          .map(_ => s"Could not load Salesforce client credentials from $codeSecret")
        _ <- Either.cond(
          app.authUrl.stripSuffix("/") == codeAuthUrl && app.clientId.trim.nonEmpty && app.clientSecret.trim.nonEmpty,
          (),
          s"Salesforce client credentials in $codeSecret must use the dev1 URL with a client ID and secret",
        )
      } yield ClientCredentials(SalesforceClientCredentials(codeAuthUrl, app.clientId, app.clientSecret))
    } else {
      for {
        app <- secrets.getSalesforceConnectedAppSecrets
        user <- secrets.getSalesforceUserSecrets
      } yield UsernamePassword(
        SFAuthConfig(app.authUrl, app.clientId, app.clientSecret, user.sfUsername, user.sfPassword, user.sfToken),
      )
    }
  }
}
