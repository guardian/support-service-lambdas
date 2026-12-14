package com.gu.sf_emails_to_s3_exporter

import ch.qos.logback.classic.{Level, Logger}
import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers
import org.slf4j.LoggerFactory

class LoggingConfigurationTest extends AnyFlatSpec with Matchers {

  "The logging configuration" should "disable HTTP wire debug logs" in {
    val rootLogger = LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME).asInstanceOf[Logger]
    val httpWireLogger = LoggerFactory.getLogger("org.apache.hc.client5.http.wire")

    rootLogger.getLevel shouldBe Level.INFO
    httpWireLogger.isDebugEnabled shouldBe false
  }
}
