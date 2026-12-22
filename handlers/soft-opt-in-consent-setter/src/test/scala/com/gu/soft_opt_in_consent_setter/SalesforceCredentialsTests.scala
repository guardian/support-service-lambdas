package com.gu.soft_opt_in_consent_setter

import com.gu.salesforce.{SFAuthConfig, SalesforceClientCredentials}
import com.gu.soft_opt_in_consent_setter.models.{SalesforceCredentials, Secrets}
import org.scalamock.scalatest.MockFactory
import org.scalatest.funsuite.AnyFunSuite
import org.scalatest.matchers.should.Matchers
import software.amazon.awssdk.services.secretsmanager.SecretsManagerClient
import software.amazon.awssdk.services.secretsmanager.model.{GetSecretValueRequest, GetSecretValueResponse}

class SalesforceCredentialsTests extends AnyFunSuite with Matchers with MockFactory {
  private val codeAuthUrl = "https://gnmtouchpoint--dev1.sandbox.my.salesforce.com"

  private def appSecret(authUrl: String) =
    GetSecretValueResponse
      .builder()
      .secretString(s"""{"authUrl":"$authUrl","clientId":"test-client","clientSecret":"test-secret"}""")
      .build()

  test("CODE loads the dedicated Connected App secret without looking up a user password") {
    val client = mock[SecretsManagerClient]
    (client
      .getSecretValue(_: GetSecretValueRequest))
      .expects(where { request: GetSecretValueRequest =>
        request.secretId() == "CODE/Salesforce/ConnectedApp/SoftOptInConsentSetter"
      })
      .returning(appSecret(codeAuthUrl))

    SalesforceCredentials.load("CODE", new Secrets("CODE", client)) shouldBe Right(
      SalesforceCredentials.ClientCredentials(
        SalesforceClientCredentials(codeAuthUrl, "test-client", "test-secret"),
      ),
    )
  }

  test("CODE rejects credentials pointing outside the dev1 sandbox") {
    val client = mock[SecretsManagerClient]
    (client
      .getSecretValue(_: GetSecretValueRequest))
      .expects(where { request: GetSecretValueRequest =>
        request.secretId() == "CODE/Salesforce/ConnectedApp/SoftOptInConsentSetter"
      })
      .returning(appSecret("https://gnmtouchpoint.my.salesforce.com"))

    SalesforceCredentials.load("CODE", new Secrets("CODE", client)).isLeft shouldBe true
  }

  test("PROD keeps using the existing Connected App and integration user credentials") {
    val client = mock[SecretsManagerClient]
    (client
      .getSecretValue(_: GetSecretValueRequest))
      .expects(where { request: GetSecretValueRequest =>
        request.secretId() == "PROD/Salesforce/ConnectedApp/TouchpointUpdate"
      })
      .returning(appSecret("https://example.com"))
    (client
      .getSecretValue(_: GetSecretValueRequest))
      .expects(where { request: GetSecretValueRequest =>
        request.secretId() == "PROD/Salesforce/User/SoftOptInConsentSetterAPIUser"
      })
      .returning(
        GetSecretValueResponse
          .builder()
          .secretString("""{"sfUsername":"user@example.com","sfPassword":"test-password","sfToken":"test-token"}""")
          .build(),
      )

    SalesforceCredentials.load("PROD", new Secrets("PROD", client)) shouldBe Right(
      SalesforceCredentials.UsernamePassword(
        SFAuthConfig(
          "https://example.com",
          "test-client",
          "test-secret",
          "user@example.com",
          "test-password",
          "test-token",
        ),
      ),
    )
  }
}
