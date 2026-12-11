package com.gu.productmove.zuora.rest

import com.gu.productmove.GuStageLive.Stage
import com.gu.productmove.{Secrets, ZuoraOAuthCredentials}
import com.gu.productmove.endpoint.move.ProductMoveEndpointTypes.*
import sttp.client3.*
import sttp.model.Uri
import zio.json.*
import zio.{Task, UIO, ZIO, ZLayer}

object ZuoraClientLive {

  private case class Token(@jsonField("access_token") accessToken: String) derives JsonDecoder

  val layer: ZLayer[SttpBackend[Task, Any] & Secrets & Stage, Nothing, ZuoraClient] =
    ZLayer {
      for {
        secrets <- ZIO.service[Secrets]
        stage <- ZIO.service[Stage]
        sttpClient <- ZIO.service[SttpBackend[Task, Any]]
        client <- make(stage, secrets.getZuoraOAuthCredentials, sttpClient)
      } yield client
    }

  private[productmove] def make(
      stage: Stage,
      credentials: Task[ZuoraOAuthCredentials],
      sttpClient: SttpBackend[Task, Any],
  ): UIO[ZuoraClient] = {
    val serverUrl = stage match {
      case Stage.CODE => "https://rest.apisandbox.zuora.com"
      case Stage.PROD => "https://rest.zuora.com"
    }

    val accessToken = for {
      oauth <- credentials
      response <- sttpClient
        .send(
          basicRequest
            .post(uri"$serverUrl/oauth/token")
            .body(
              "grant_type" -> "client_credentials",
              "client_id" -> oauth.clientId,
              "client_secret" -> oauth.clientSecret,
            )
            .followRedirects(false)
            .logSettings(
              logRequestBody = Some(false),
              logResponseBody = Some(false),
              logRequestHeaders = Some(false),
              logResponseHeaders = Some(false),
            ),
        )
        .orElseFail(new IllegalStateException("Could not request a Zuora OAuth token"))
      body <- ZIO
        .fromEither(response.body)
        .orElseFail(new IllegalStateException(s"Zuora OAuth token request returned HTTP ${response.code.code}"))
      token <- ZIO
        .fromEither(body.fromJson[Token].filterOrElse(_.accessToken.trim.nonEmpty, "Empty token"))
        .orElseFail(new IllegalStateException("Invalid Zuora OAuth token response"))
    } yield token.accessToken

    accessToken.memoize.map(new ZuoraClientLive(uri"$serverUrl/v1/", sttpClient, _))
  }
}

private class ZuoraClientLive(baseUrl: Uri, sttpClient: SttpBackend[Task, Any], accessToken: Task[String])
    extends ZuoraClient {

  override def send(request: Request[Either[String, String], Any]): Task[String] =
    for {
      token <- accessToken
      response <- sttpClient.send(
        request
          .header("zuora-version", "211.0")
          .auth
          .bearer(token)
          .logSettings(logRequestHeaders = Some(false))
          .copy(uri = baseUrl.resolve(request.uri)),
      )
      body <- ZIO.fromEither(response.body).mapError(error => new Throwable(s"response failure: $error"))
    } yield body
}

trait ZuoraClient {

  def send(request: Request[Either[String, String], Any]): Task[String]

}

// zuora commonly returns status = 200 and success = false.
// this usually causes a deserialisation error and often makes it hard to understand what went wrong
// This detects that and stops straight away.
object ZuoraRestBody {

  case class ZuoraClientError(message: String, reasons: List[Reason]) extends Throwable(message)

  // the `/v1/object/` endpoint which we are using to get the user's payment method does not have a success property, and instead returns `size: "0"` if nothing was found
  // Zuora either returns a "success" property with a lower or upper case starting letter, hence the need for SuccessCheckLowercase and SuccessCheckCapitalised enums
  enum ZuoraSuccessCheck {
    case SuccessCheckSize, SuccessCheckLowercase, SuccessCheckCapitalised, None
  }

  case class Reason(
      code: Int,
      message: String,
  ) derives JsonDecoder

  case class ZuoraSuccessCapitalised(Success: Boolean, reasons: Option[List[Reason]]) derives JsonDecoder
  case class ZuoraSuccessLowercase(success: Boolean, reasons: Option[List[Reason]]) derives JsonDecoder
  case class ZuoraSuccessSize(size: Option[Int]) derives JsonDecoder

  def attemptDecode[A](body: String)(implicit decoder: JsonDecoder[A]) =
    body.fromJson[A].left.map(e => new Throwable("attempt decode: " + e))

  def parseIfSuccessful[A: JsonDecoder](
      body: String,
      zuoraSuccessCheck: ZuoraSuccessCheck,
  ): Either[Throwable, A] = {
    val isSuccessful: Either[Throwable, Unit] = zuoraSuccessCheck match {
      case ZuoraSuccessCheck.SuccessCheckSize =>
        for {
          zuoraResponse <- attemptDecode[ZuoraSuccessSize](body)
          succeeded = zuoraResponse.size.isEmpty // size field only exists if it's not found.
          _ <- if (succeeded) Right(()) else Left(new Throwable(s"size = 0, body: $body"))
        } yield ()

      case ZuoraSuccessCheck.SuccessCheckLowercase =>
        for {
          zuoraResponse <- attemptDecode[ZuoraSuccessLowercase](body)
          _ <-
            if (zuoraResponse.success) Right(())
            else Left(ZuoraClientError(body, zuoraResponse.reasons.getOrElse(Nil)))
        } yield ()

      case ZuoraSuccessCheck.SuccessCheckCapitalised =>
        for {
          zuoraResponse <- attemptDecode[ZuoraSuccessCapitalised](body)
          _ <-
            if (zuoraResponse.Success) Right(())
            else Left(ZuoraClientError(body, zuoraResponse.reasons.getOrElse(Nil)))
        } yield ()
      case ZuoraSuccessCheck.None => Right(())
    }

    isSuccessful.flatMap(_ =>
      body.fromJson[A].left.map(errorMessage => new Throwable(s"json parsing error $errorMessage with body $body")),
    )
  }

}
