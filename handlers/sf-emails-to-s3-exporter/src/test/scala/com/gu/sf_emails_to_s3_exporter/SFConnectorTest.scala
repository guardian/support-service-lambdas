package com.gu.sf_emails_to_s3_exporter

import io.circe.parser.decode
import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers

class SFConnectorTest extends AnyFlatSpec with Matchers {

  "authParameters" should "use the client credentials flow" in {
    val config = SalesforceConfig(
      authUrl = "https://example.my.salesforce.com",
      clientId = "client-id",
      clientSecret = "client-secret",
      apiVersion = "v50.0",
    )

    SFConnector.authParameters(config) shouldBe Seq(
      "grant_type" -> "client_credentials",
      "client_id" -> "client-id",
      "client_secret" -> "client-secret",
    )
  }

  "sfAuthDetailsDecoder" should "decode the Salesforce token response" in {
    decode[SFConnector.SfAuthDetails](
      """{"access_token":"test-token","instance_url":"https://example.my.salesforce.com"}""",
    ) shouldBe Right(
      SFConnector.SfAuthDetails(
        accessToken = "test-token",
        instanceUrl = "https://example.my.salesforce.com",
      ),
    )
  }
}
