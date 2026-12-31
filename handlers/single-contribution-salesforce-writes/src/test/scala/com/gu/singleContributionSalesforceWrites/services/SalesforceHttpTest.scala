package com.gu.singleContributionSalesforceWrites.services

import com.gu.singleContributionSalesforceWrites.models.HttpRequestError
import com.gu.singleContributionSalesforceWrites.services.SalesforceCredentials.SalesforceConnectedApp
import com.sun.net.httpserver.HttpServer
import io.circe.parser.parse
import org.scalatest.Assertion
import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers

import java.net.InetSocketAddress
import java.nio.charset.StandardCharsets.UTF_8
import java.util.concurrent.atomic.{AtomicInteger, AtomicReference}

class SalesforceHttpTest extends AnyFlatSpec with Matchers {
  private val contribution = CreateSingleContributionRecordRequestData(
    Amount__c = 5,
    Country_Code__c = "GB",
    Country_Subdivision_Code__c = None,
    Currency__c = "GBP",
    Email__c = "supporter@example.com",
    Identity_ID__c = None,
    Payment_Date__c = "2026-01-01",
    Payment_ID__c = Some("payment-id"),
    Payment_Provider__c = "STRIPE",
    Payment_Status__c = "Paid",
    Postal_Code__c = None,
  )

  "Salesforce" should "send a JSON upsert with PATCH" in {
    val response = """{"id":"record-id","success":true,"created":true,"errors":[]}"""

    val request = withServer(201, response) { endpoint =>
      Salesforce.makeHttpRequest(endpoint, "test-token", contribution) shouldBe
        Right(CreateSingleContributionRecordResponseData("record-id", true, true, Nil))
    }

    request.method shouldBe "PATCH"
    request.authorization shouldBe "Bearer test-token"
    request.contentType should startWith("application/json")
    parse(request.body).flatMap(_.hcursor.get[String]("Payment_ID__c")) shouldBe Right("payment-id")
  }

  it should "return the response body as a request error when Salesforce rejects the upsert" in {
    val response = """[{"errorCode":"INVALID_FIELD","message":"Unknown field"}]"""

    withServer(400, response) { endpoint =>
      Salesforce.makeHttpRequest(endpoint, "test-token", contribution) shouldBe Left(HttpRequestError(response))
    }
  }

  it should "retry a repeatable PATCH after a request timeout response" in {
    val attempts = new AtomicInteger(0)
    val response = """{"id":"record-id","success":true,"created":false,"errors":[]}"""

    withServer(if (attempts.incrementAndGet() == 1) 408 else 200, response) { endpoint =>
      Salesforce.makeHttpRequest(endpoint, "test-token", contribution) shouldBe
        Right(CreateSingleContributionRecordResponseData("record-id", true, false, Nil))
    }

    attempts.get() shouldBe 2
  }

  "SalesforceCredentials" should "POST the encoded client credentials form" in {
    val response =
      """{"access_token":"test-token","instance_url":"https://example.com","id":"id","token_type":"Bearer","issued_at":"0","signature":"signature"}"""

    val request = withServer(200, response) { endpoint =>
      SalesforceCredentials.makeHttpRequest(endpoint, SalesforceConnectedApp("test+id", "a&b")) shouldBe Right(
        SalesforceCredentials.GetAccessTokenResponseData(
          "test-token",
          "https://example.com",
          "id",
          "Bearer",
          "0",
          "signature",
        ),
      )
    }

    request.method shouldBe "POST"
    request.contentType should startWith("application/x-www-form-urlencoded")
    val expectedForm = Seq(
      "grant_type" -> "client_credentials",
      "client_id" -> "test%2Bid",
      "client_secret" -> "a%26b",
    )
    request.body shouldBe expectedForm.map { case (name, value) => s"$name=$value" }.mkString("&")
  }

  private def withServer(status: => Int, response: String)(call: String => Assertion): RecordedRequest = {
    val request = new AtomicReference[RecordedRequest]()
    val server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0)
    server.createContext(
      "/",
      exchange => {
        try {
          request.set(
            RecordedRequest(
              exchange.getRequestMethod,
              exchange.getRequestHeaders.getFirst("Authorization"),
              exchange.getRequestHeaders.getFirst("Content-Type"),
              new String(exchange.getRequestBody.readAllBytes(), UTF_8),
            ),
          )
          val body = response.getBytes(UTF_8)
          exchange.sendResponseHeaders(status, body.length.toLong)
          exchange.getResponseBody.write(body)
        } finally exchange.close()
      },
    )
    server.start()

    try {
      call(s"http://127.0.0.1:${server.getAddress.getPort}/")
      request.get()
    } finally server.stop(0)
  }
}

private case class RecordedRequest(method: String, authorization: String, contentType: String, body: String)
