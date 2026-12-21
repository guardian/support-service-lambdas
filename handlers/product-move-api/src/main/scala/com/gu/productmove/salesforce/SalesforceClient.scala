package com.gu.productmove.salesforce

import sttp.client3.quick.basicRequest
import com.gu.productmove.{AwsS3, Secrets}
import com.gu.productmove.GuReaderRevenuePrivateS3.{bucket, key}
import com.gu.productmove.GuStageLive.Stage
import com.gu.productmove.Util.getFromEnv
import com.gu.productmove.endpoint.move.ProductMoveEndpointTypes.{ErrorResponse, InternalServerError}
import sttp.capabilities.zio.ZioStreams
import sttp.capabilities.{Effect, WebSockets}
import sttp.client3.*
import sttp.client3.httpclient.zio.HttpClientZioBackend
import sttp.client3.ziojson.*
import sttp.model.Uri
import zio.json.*
import zio.{IO, RIO, RLayer, Task, ZIO, ZLayer}

import java.time.LocalDate
import scala.concurrent.duration.{Duration, SECONDS}

case class SalesforceAuthDetails(
    @jsonField("access_token") accessToken: String,
    @jsonField("instance_url") instanceUrl: String,
)

given JsonDecoder[SalesforceAuthDetails] = DeriveJsonDecoder.gen[SalesforceAuthDetails]

trait SalesforceClient {
  def get[Response: JsonDecoder](relativeUrl: Uri): Task[Response]
  def post[Request: JsonEncoder, Response: JsonDecoder](input: Request, relativeUrl: Uri): Task[Response]
}

object SalesforceClientLive {

  val layer: RLayer[SttpBackend[Task, Any] & Secrets, SalesforceClient] =
    ZLayer.fromZIO(
      for {
        secrets <- ZIO.service[Secrets]
        salesforceSSLSecrets <- secrets.getSalesforceSSLSecrets
        url = salesforceSSLSecrets.url
        clientId = salesforceSSLSecrets.clientId
        clientSecret = salesforceSSLSecrets.clientSecret
        username = salesforceSSLSecrets.username
        loginPassphrase = salesforceSSLSecrets.loginPassphrase
        token = salesforceSSLSecrets.token

        _ <- ZIO.log("salesforceUrl: " + url)
        _ <- ZIO.log("salesforceUsername: " + username)

        sttpClient <- ZIO.service[SttpBackend[Task, Any]]
        auth <- basicRequest
          .contentType("application/x-www-form-urlencoded")
          .body(
            Map(
              "grant_type" -> "password",
              "client_id" -> clientId,
              "client_secret" -> clientSecret,
              "username" -> username,
              "password" -> s"${loginPassphrase}${token}",
            ),
          )
          .post(uri"${url}/services/oauth2/token")
          .response(asJson[SalesforceAuthDetails])
          .send(sttpClient)
          .map { response =>
            response.body match {
              case Left(err) => println(s"Received an error getting access_token from Salesforce: $err")
              case Right(body) => println(s"Successfully received access_token from Salesforce: $body")
            }
            response.body
          }
          .absolve
        base_uri <- ZIO.fromEither(Uri.parse(auth.instanceUrl).left.map(e => new Throwable(s"url parsing error: $e")))

      } yield new SalesforceClient {

        override def get[Response: JsonDecoder](relativeUrl: Uri): Task[Response] = {
          val absoluteUri = base_uri.resolve(relativeUrl)

          basicRequest
            .headers(
              Map(
                "Authorization" -> s"Bearer ${auth.accessToken}",
              ),
            )
            .get(absoluteUri)
            .response(asJson[Response])
            .send(sttpClient)
            .map { response =>
              response.body match {
                case Left(err) => println(s"Received an error from Salesforce endpoint: $err")
                case Right(body) => println(s"Received a successful response from Salesforce endpoint: $body")
              }
              response.body
            }
            .absolve
        }

        override def post[Request: JsonEncoder, Response: JsonDecoder](
            input: Request,
            relativeUrl: Uri,
        ): Task[Response] = {
          val absoluteUri = base_uri.resolve(relativeUrl)

          basicRequest
            .contentType("application/json")
            .headers(
              Map(
                "Authorization" -> s"Bearer ${auth.accessToken}",
              ),
            )
            .post(absoluteUri)
            .body(input.toJson)
            .response(asJson[Response])
            .send(sttpClient)
            .map { response =>
              response.body match {
                case Left(err) => println(s"Received an error from Salesforce endpoint: $err")
                case Right(body) => println(s"Received a successful response from Salesforce endpoint: $body")
              }
              response.body
            }
            .absolve
        }
      },
    )
}
