package com.gu.singleContributionSalesforceWrites

import com.gu.singleContributionSalesforceWrites.handlers.CreateSalesforceSingleContributionRecordHandler
import org.scalatest.flatspec.AnyFlatSpec
import org.scalatest.matchers.should.Matchers

import java.io.DataInputStream
import scala.util.Using

class JavaReleaseTest extends AnyFlatSpec with Matchers {
  "The contribution handler" should "be compiled for Java 21" in {
    val handler = CreateSalesforceSingleContributionRecordHandler.getClass
    val classFile = "/" + handler.getName.replace('.', '/') + ".class"

    Using.resource(new DataInputStream(handler.getResourceAsStream(classFile))) { input =>
      input.readInt() shouldBe 0xcafebabe
      input.skipBytes(2) shouldBe 2
      input.readUnsignedShort() shouldBe 65
    }
  }
}
