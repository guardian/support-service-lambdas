package com.gu.soft_opt_in_consent_setter

import com.gu.salesforce.{SFAuthConfig, SalesforceClientCredentials}
import com.gu.soft_opt_in_consent_setter.models.SalesforceCredentials
import com.sun.net.httpserver.HttpServer
import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers

import java.net.{InetSocketAddress, URLDecoder}
import java.nio.charset.StandardCharsets
import java.util.concurrent.atomic.AtomicReference

class HttpClientTests extends AnyFlatSpec with Matchers {
  "HttpClient.patch" should "send a PATCH request on Java 21" in {
    val receivedMethod = new AtomicReference[String]()
    val receivedBody = new AtomicReference[String]()
    val receivedAuthorization = new AtomicReference[String]()
    val server = HttpServer.create(new InetSocketAddress("localhost", 0), 0)
    server.createContext(
      "/consents",
      exchange => {
        receivedMethod.set(exchange.getRequestMethod)
        receivedBody.set(new String(exchange.getRequestBody.readAllBytes(), StandardCharsets.UTF_8))
        receivedAuthorization.set(exchange.getRequestHeaders.getFirst("Authorization"))
        exchange.sendResponseHeaders(204, -1)
        exchange.close()
      },
    )
    server.start()

    try {
      val response = HttpClient.patch(
        s"http://localhost:${server.getAddress.getPort}/consents",
        """{"similar_guardian_products":true}""",
        headers = Seq("Authorization" -> "Bearer token"),
      )

      response shouldBe Right(HttpResponse("", 204))
      receivedMethod.get() shouldBe "PATCH"
      receivedBody.get() shouldBe """{"similar_guardian_products":true}"""
      receivedAuthorization.get() shouldBe "Bearer token"
    } finally server.stop(0)
  }

  "HttpClient.get" should "encode query parameters" in {
    val receivedMethod = new AtomicReference[String]()
    val receivedQuery = new AtomicReference[String]()
    val server = HttpServer.create(new InetSocketAddress("localhost", 0), 0)
    server.createContext(
      "/query",
      exchange => {
        receivedMethod.set(exchange.getRequestMethod)
        receivedQuery.set(exchange.getRequestURI.getRawQuery)
        val responseBody = "{}".getBytes(StandardCharsets.UTF_8)
        exchange.sendResponseHeaders(200, responseBody.length.toLong)
        exchange.getResponseBody.write(responseBody)
        exchange.close()
      },
    )
    server.start()

    try {
      val response = HttpClient.get(
        s"http://localhost:${server.getAddress.getPort}/query",
        queryParameters = Seq("q" -> "A&B + C"),
      )

      response shouldBe Right(HttpResponse("{}", 200))
      receivedMethod.get() shouldBe "GET"
      receivedQuery.get() shouldBe "q=A%26B%20%2B%20C"
    } finally server.stop(0)
  }

  "SalesforceConnector" should "send the form fields required by each authentication flow" in {
    val receivedMethod = new AtomicReference[String]()
    val receivedBody = new AtomicReference[String]()
    val receivedContentType = new AtomicReference[String]()
    val server = HttpServer.create(new InetSocketAddress("localhost", 0), 0)
    server.createContext(
      "/services/oauth2/token",
      exchange => {
        receivedMethod.set(exchange.getRequestMethod)
        receivedBody.set(new String(exchange.getRequestBody.readAllBytes(), StandardCharsets.UTF_8))
        receivedContentType.set(exchange.getRequestHeaders.getFirst("Content-Type"))
        val responseBody = "{}".getBytes(StandardCharsets.UTF_8)
        exchange.sendResponseHeaders(200, responseBody.length.toLong)
        exchange.getResponseBody.write(responseBody)
        exchange.close()
      },
    )
    server.start()

    try {
      val authUrl = s"http://localhost:${server.getAddress.getPort}"
      val clientCredentials = SalesforceCredentials.ClientCredentials(
        SalesforceClientCredentials(authUrl, "test-client", "test-secret"),
      )
      val legacyCredentials = SalesforceCredentials.UsernamePassword(
        SFAuthConfig(authUrl, "test-client", "test-secret", "user@example.com", "test-password", "test-token"),
      )
      def sentFields = receivedBody
        .get()
        .split("&")
        .map { entry =>
          val pair = entry.split("=", 2)
          pair(0) -> URLDecoder.decode(pair(1), StandardCharsets.UTF_8)
        }
        .toMap

      SalesforceConnector.sendAuthReq(clientCredentials) shouldBe Right(HttpResponse("{}", 200))
      receivedMethod.get() shouldBe "POST"
      sentFields shouldBe Map(
        "grant_type" -> "client_credentials",
        "client_id" -> "test-client",
        "client_secret" -> "test-secret",
      )
      receivedContentType.get() should startWith("application/x-www-form-urlencoded")

      SalesforceConnector.sendAuthReq(legacyCredentials) shouldBe Right(HttpResponse("{}", 200))
      sentFields shouldBe Map(
        "grant_type" -> "password",
        "client_id" -> "test-client",
        "client_secret" -> "test-secret",
        "username" -> "user@example.com",
        "password" -> "test-passwordtest-token",
      )
    } finally server.stop(0)
  }
}
