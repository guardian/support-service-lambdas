package com.gu.productmove.salesforce

import com.gu.productmove.SalesforceSSLSecrets
import upickle.default.read
import zio.Scope
import zio.json.*
import zio.test.*

object SalesforceConfigSpec extends ZIOSpecDefault {
  override def spec: Spec[TestEnvironment & Scope, Any] =
    test("decodes the existing Salesforce configuration and OAuth response fields") {
      val config = read[SalesforceSSLSecrets](
        """{
          |  "url": "https://salesforce.example.com",
          |  "client_id": "test-client",
          |  "client_secret": "fixture",
          |  "username": "test-user",
          |  "password": "example",
          |  "token": "test-security-token"
          |}""".stripMargin,
      )
      val auth = """{"access_token":"test-access","instance_url":"https://salesforce.example.com"}"""
        .fromJson[SalesforceAuthDetails]
      assertTrue(
        config.clientId == "test-client",
        config.clientSecret == "fixture",
        config.loginPassphrase == "example",
        auth == Right(SalesforceAuthDetails("test-access", "https://salesforce.example.com")),
      )
    }
}
