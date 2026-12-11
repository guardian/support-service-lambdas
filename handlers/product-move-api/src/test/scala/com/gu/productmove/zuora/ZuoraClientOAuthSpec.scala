package com.gu.productmove.zuora

import com.gu.productmove.GuStageLive.Stage
import com.gu.productmove.ZuoraOAuthCredentials
import com.gu.productmove.zuora.rest.ZuoraClientLive
import sttp.client3.*
import sttp.client3.httpclient.zio.HttpClientZioBackend
import sttp.model.{Method, StatusCode}
import zio.*
import zio.test.*

object ZuoraClientOAuthSpec extends ZIOSpecDefault {
  private val credentials = ZIO.succeed(ZuoraOAuthCredentials("test-client", "test-client-password"))
  private val accountRequest = basicRequest.get(uri"accounts/test-account/summary")

  override def spec: Spec[TestEnvironment & Scope, Any] =
    suite("ZuoraClientOAuth")(
      test("uses one CODE token for multiple requests and keeps credentials out of HTTP logs") {
        for {
          requests <- Ref.make(List.empty[Request[?, ?]])
          backend = HttpClientZioBackend.stub.whenAnyRequest.thenRespondF { request =>
            requests
              .update(_ :+ request)
              .as(
                Response.ok(
                  if (request.method == Method.POST) """{"access_token":"test-token"}""" else """{"success":true}""",
                ),
              )
          }
          client <- ZuoraClientLive.make(Stage.CODE, credentials, backend)
          _ <- client.send(accountRequest)
          _ <- client.send(accountRequest)
          sent <- requests.get
        } yield {
          val tokenRequest = sent.head
          val apiRequests = sent.tail
          val form = tokenRequest.body match {
            case body: StringBody => body.s.split("&").toSet
            case _ => Set.empty[String]
          }
          val expectedForm = Map(
            "grant_type" -> "client_credentials",
            "client_id" -> "test-client",
            "client_secret" -> "test-client-password",
          ).map { case (key, value) => s"$key=$value" }.toSet
          assertTrue(
            sent.map(_.uri.toString) == List(
              "https://rest.apisandbox.zuora.com/oauth/token",
              "https://rest.apisandbox.zuora.com/v1/accounts/test-account/summary",
              "https://rest.apisandbox.zuora.com/v1/accounts/test-account/summary",
            ),
            tokenRequest.method == Method.POST,
            form == expectedForm,
            tokenRequest.loggingOptions.flatMap(_.logRequestBody).contains(false),
            tokenRequest.loggingOptions.flatMap(_.logResponseBody).contains(false),
            apiRequests.forall(_.header("Authorization").contains("Bearer test-token")),
            apiRequests.forall(_.header("zuora-version").contains("211.0")),
            apiRequests.forall(_.header("apiAccessKeyId").isEmpty),
            apiRequests.forall(_.header("apiSecretAccessKey").isEmpty),
            apiRequests.forall(_.loggingOptions.flatMap(_.logRequestHeaders).contains(false)),
          )
        }
      },
      test("does not send an API request when Zuora rejects authentication") {
        for {
          requests <- Ref.make(List.empty[String])
          backend = HttpClientZioBackend.stub.whenAnyRequest.thenRespondF { request =>
            requests
              .update(_ :+ request.uri.toString)
              .as(
                Response("sensitive OAuth response", StatusCode.Unauthorized),
              )
          }
          client <- ZuoraClientLive.make(Stage.PROD, credentials, backend)
          result <- client.send(accountRequest).either
          sent <- requests.get
        } yield assertTrue(
          sent == List("https://rest.zuora.com/oauth/token"),
          result.left.toOption.exists(_.getMessage == "Zuora OAuth token request returned HTTP 401"),
        )
      },
      test("rejects a blank token in a successful response") {
        val backend = HttpClientZioBackend.stub
          .whenRequestMatches(_.uri.path == Seq("oauth", "token"))
          .thenRespond("""{"access_token":" "}""")
        for {
          client <- ZuoraClientLive.make(Stage.CODE, credentials, backend)
          result <- client.send(accountRequest).either
        } yield assertTrue(
          result.left.toOption.exists(_.getMessage == "Invalid Zuora OAuth token response"),
        )
      },
    )
}
