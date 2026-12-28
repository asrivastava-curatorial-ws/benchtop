/** Projects to try things with. */
import type { TextFile } from './xsd';

const ORDER_XSD = `<?xml version="1.0" encoding="UTF-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns="urn:museum:shop" targetNamespace="urn:museum:shop" elementFormDefault="qualified">
  <xs:element name="order" type="Order">
    <xs:annotation>
      <xs:documentation>One order from the museum shop.</xs:documentation>
    </xs:annotation>
  </xs:element>

  <xs:complexType name="Order">
    <xs:sequence>
      <xs:element name="buyer" type="Person"/>
      <xs:choice>
        <xs:element name="pickup" type="xs:date"/>
        <xs:element name="delivery" type="Address"/>
      </xs:choice>
      <xs:element name="line" type="Line" maxOccurs="unbounded"/>
      <xs:element name="note" type="xs:string" minOccurs="0">
        <xs:annotation>
          <xs:documentation>Anything the packer should know.</xs:documentation>
        </xs:annotation>
      </xs:element>
    </xs:sequence>
    <xs:attribute name="id" type="xs:ID" use="required"/>
    <xs:attribute name="date" type="xs:date" use="required"/>
    <xs:attribute name="status" type="Status" default="new"/>
  </xs:complexType>

  <xs:complexType name="Person">
    <xs:sequence>
      <xs:element name="name" type="xs:string"/>
      <xs:element name="email" type="xs:string" minOccurs="0"/>
    </xs:sequence>
  </xs:complexType>

  <xs:complexType name="Address">
    <xs:sequence>
      <xs:element name="street" type="xs:string"/>
      <xs:element name="city" type="xs:string"/>
      <xs:element name="pin" type="Pin"/>
    </xs:sequence>
  </xs:complexType>

  <xs:complexType name="Line">
    <xs:sequence>
      <xs:element name="title" type="xs:string"/>
      <xs:element name="quantity" type="xs:positiveInteger"/>
      <xs:element name="price" type="Amount"/>
    </xs:sequence>
    <xs:attribute name="sku" type="Sku" use="required"/>
  </xs:complexType>

  <xs:simpleType name="Status">
    <xs:restriction base="xs:string">
      <xs:enumeration value="new"/>
      <xs:enumeration value="paid"/>
      <xs:enumeration value="sent"/>
    </xs:restriction>
  </xs:simpleType>
  <xs:simpleType name="Amount">
    <xs:restriction base="xs:decimal">
      <xs:minInclusive value="0"/>
      <xs:fractionDigits value="2"/>
    </xs:restriction>
  </xs:simpleType>
  <xs:simpleType name="Sku">
    <xs:annotation>
      <xs:documentation>Three letters, a dash and four digits.</xs:documentation>
    </xs:annotation>
    <xs:restriction base="xs:string">
      <xs:pattern value="[A-Z]{3}-\\d{4}"/>
    </xs:restriction>
  </xs:simpleType>
  <xs:simpleType name="Pin">
    <xs:restriction base="xs:string">
      <xs:pattern value="[1-9]\\d{5}"/>
    </xs:restriction>
  </xs:simpleType>
</xs:schema>
`;

const ORDER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<order xmlns="urn:museum:shop" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="urn:museum:shop order.xsd" id="o-1042" date="2026-12-26" status="paid">
  <buyer>
    <name>Asha Rao</name>
    <email>asha@example.org</email>
  </buyer>
  <delivery>
    <street>12 Kasturba Road</street>
    <city>Bengaluru</city>
    <pin>560001</pin>
  </delivery>
  <line sku="KIT-0031">
    <title>Steam engine kit</title>
    <quantity>1</quantity>
    <price>1450.00</price>
  </line>
  <line sku="MAG-0007">
    <title>Magnet set</title>
    <quantity>3</quantity>
    <price>120.50</price>
  </line>
  <line sku="BUK-0110">
    <title>The Sky Above Bengaluru</title>
    <quantity>2</quantity>
    <price>299.00</price>
  </line>
  <note>Please pack the kit on its own.</note>
</order>
`;

const ORDER_XSL = `<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:s="urn:museum:shop" exclude-result-prefixes="s">
  <xsl:output method="html" encoding="UTF-8" indent="yes"/>
  <xsl:param name="currency" select="'Rs'"/>

  <xsl:template match="/s:order">
    <html lang="en">
      <head>
        <title>Order <xsl:value-of select="@id"/></title>
      </head>
      <body>
        <h1>Order <xsl:value-of select="@id"/></h1>
        <p>For <xsl:value-of select="s:buyer/s:name"/>, <xsl:value-of select="@date"/></p>
        <table border="1">
          <tr><th>Item</th><th>Quantity</th><th>Cost</th></tr>
          <xsl:apply-templates select="s:line">
            <xsl:sort select="s:title"/>
          </xsl:apply-templates>
          <tr>
            <th colspan="2">Total</th>
            <td>
              <xsl:call-template name="total">
                <xsl:with-param name="lines" select="s:line"/>
              </xsl:call-template>
            </td>
          </tr>
        </table>
        <xsl:if test="s:note">
          <p><em><xsl:value-of select="s:note"/></em></p>
        </xsl:if>
      </body>
    </html>
  </xsl:template>

  <xsl:template match="s:line">
    <xsl:variable name="cost" select="s:quantity * s:price"/>
    <tr>
      <td><xsl:value-of select="s:title"/></td>
      <td><xsl:value-of select="s:quantity"/></td>
      <td><xsl:value-of select="concat($currency, ' ', format-number($cost, '#,##0.00'))"/></td>
    </tr>
  </xsl:template>

  <!-- Adds quantity times price, one line after another. -->
  <xsl:template name="total">
    <xsl:param name="lines"/>
    <xsl:param name="sum" select="0"/>
    <xsl:choose>
      <xsl:when test="$lines">
        <xsl:call-template name="total">
          <xsl:with-param name="lines" select="$lines[position() &gt; 1]"/>
          <xsl:with-param name="sum" select="$sum + $lines[1]/s:quantity * $lines[1]/s:price"/>
        </xsl:call-template>
      </xsl:when>
      <xsl:otherwise>
        <xsl:value-of select="concat($currency, ' ', format-number($sum, '#,##0.00'))"/>
      </xsl:otherwise>
    </xsl:choose>
  </xsl:template>
</xsl:stylesheet>
`;

const ORDER_SCH = `<?xml version="1.0" encoding="UTF-8"?>
<sch:schema xmlns:sch="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2">
  <sch:title>House rules for orders</sch:title>
  <sch:ns prefix="s" uri="urn:museum:shop"/>
  <sch:pattern id="lines">
    <sch:title>Lines</sch:title>
    <sch:rule context="s:line">
      <sch:assert test="count(../s:line[@sku = current()/@sku]) = 1">The item <sch:value-of select="@sku"/> is there more than once.</sch:assert>
      <sch:report test="s:quantity &gt; 10" role="warning">More than ten of <sch:value-of select="s:title"/>: check the stock.</sch:report>
    </sch:rule>
  </sch:pattern>
  <sch:pattern id="sending">
    <sch:title>Sending</sch:title>
    <sch:rule context="s:order[s:delivery]">
      <sch:let name="sum" value="sum(for $l in s:line return $l/s:quantity * $l/s:price)"/>
      <sch:assert test="s:buyer/s:email">A delivery needs an e-mail address.</sch:assert>
      <sch:report test="$sum lt 2500" role="info">The order comes to <sch:value-of select="$sum"/>, so delivery is charged.</sch:report>
    </sch:rule>
  </sch:pattern>
</sch:schema>
`;

const ORDER_XQ = `(: What was bought, dearest first. :)
declare default element namespace "urn:museum:shop";

<bought>{
  for $line in /order/line
  let $cost := $line/quantity * $line/price
  order by $cost descending
  return <item sku="{$line/@sku}" cost="{$cost}">{string($line/title)}</item>
}</bought>
`;

const INVOICE = `{
  "invoice": {
    "number": "o-1",
    "customer": { "name": "Someone", "city": "Somewhere" },
    "items": [
      { "code": "ABC-0001", "text": "Thing", "count": 1, "amount": 10.5 }
    ],
    "total": 10.5,
    "paid": false
  }
}
`;

const ORDER_MAP = `{
  "format": "benchtop-map",
  "version": 1,
  "source": { "kind": "xml", "file": "order.xsd", "root": "order" },
  "target": { "kind": "json", "file": "invoice.json" },
  "rules": {
    "/root/invoice/number": { "value": "{/n1:order/@id}" },
    "/root/invoice/customer/name": { "value": "{/n1:order/n1:buyer/n1:name}" },
    "/root/invoice/customer/city": { "value": "{/n1:order/n1:delivery/n1:city}" },
    "/root/invoice/items": { "each": "/n1:order/n1:line" },
    "/root/invoice/items/code": { "value": "{/n1:order/n1:line/@sku}" },
    "/root/invoice/items/text": { "value": "{/n1:order/n1:line/n1:title}" },
    "/root/invoice/items/count": { "value": "{/n1:order/n1:line/n1:quantity}" },
    "/root/invoice/items/amount": { "value": "{/n1:order/n1:line/n1:quantity} * {/n1:order/n1:line/n1:price}" },
    "/root/invoice/total": { "value": "sum(for $l in {/n1:order/n1:line} return $l/n1:quantity * $l/n1:price)" },
    "/root/invoice/paid": { "value": "{/n1:order/@status} != 'new'" }
  }
}
`;

const MEMBERS_SCHEMA = `{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Members",
  "description": "Friends of the museum.",
  "type": "object",
  "required": ["members"],
  "properties": {
    "$schema": { "type": "string" },
    "members": {
      "type": "array",
      "items": { "$ref": "#/$defs/member" }
    }
  },
  "additionalProperties": false,
  "$defs": {
    "member": {
      "type": "object",
      "required": ["id", "name", "level"],
      "properties": {
        "id": { "type": "integer", "minimum": 1 },
        "name": { "type": "string", "minLength": 1, "description": "As on the card." },
        "level": { "enum": ["junior", "senior", "patron"] },
        "since": { "type": "string", "format": "date" },
        "email": { "type": "string", "format": "email" },
        "visits": { "type": "array", "items": { "$ref": "#/$defs/visit" } }
      },
      "additionalProperties": false
    },
    "visit": {
      "type": "object",
      "required": ["on"],
      "properties": {
        "on": { "type": "string", "format": "date" },
        "guests": { "type": "integer", "minimum": 0, "maximum": 10 }
      },
      "additionalProperties": false
    }
  }
}
`;
const MEMBERS = `{
  "$schema": "members.schema.json",
  "members": [
    {
      "id": 1,
      "name": "Asha Rao",
      "level": "patron",
      "since": "2019-04-02",
      "email": "asha@example.org",
      "visits": [
        { "on": "2026-11-14", "guests": 2 },
        { "on": "2026-12-20", "guests": 0 }
      ]
    },
    {
      "id": 2,
      "name": "Ravi Kumar",
      "level": "junior",
      "since": "2025-06-10",
      "visits": []
    }
  ]
}
`;

const CLOCK_WSDL = `<?xml version="1.0" encoding="UTF-8"?>
<wsdl:definitions name="Clock" targetNamespace="urn:museum:clock" xmlns:tns="urn:museum:clock" xmlns:t="urn:museum:clock:types" xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/" xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/" xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <wsdl:documentation>Opening hours of the museum. An example: no service answers at this address.</wsdl:documentation>
  <wsdl:types>
    <xs:schema targetNamespace="urn:museum:clock:types" elementFormDefault="qualified">
      <xs:element name="HoursRequest">
        <xs:complexType>
          <xs:sequence>
            <xs:element name="day" type="xs:date"/>
            <xs:element name="gallery" type="xs:string" minOccurs="0"/>
          </xs:sequence>
        </xs:complexType>
      </xs:element>
      <xs:element name="HoursReply">
        <xs:complexType>
          <xs:sequence>
            <xs:element name="opens" type="xs:time"/>
            <xs:element name="closes" type="xs:time"/>
          </xs:sequence>
        </xs:complexType>
      </xs:element>
    </xs:schema>
  </wsdl:types>
  <wsdl:message name="HoursIn"><wsdl:part name="body" element="t:HoursRequest"/></wsdl:message>
  <wsdl:message name="HoursOut"><wsdl:part name="body" element="t:HoursReply"/></wsdl:message>
  <wsdl:portType name="ClockPort">
    <wsdl:operation name="Hours">
      <wsdl:documentation>When the museum is open on a day.</wsdl:documentation>
      <wsdl:input message="tns:HoursIn"/>
      <wsdl:output message="tns:HoursOut"/>
    </wsdl:operation>
  </wsdl:portType>
  <wsdl:binding name="ClockSoap" type="tns:ClockPort">
    <soap:binding style="document" transport="http://schemas.xmlsoap.org/soap/http"/>
    <wsdl:operation name="Hours">
      <soap:operation soapAction="urn:museum:clock/Hours"/>
      <wsdl:input><soap:body use="literal"/></wsdl:input>
      <wsdl:output><soap:body use="literal"/></wsdl:output>
    </wsdl:operation>
  </wsdl:binding>
  <wsdl:service name="Clock">
    <wsdl:port name="ClockSoap" binding="tns:ClockSoap"><soap:address location="http://localhost:8080/clock"/></wsdl:port>
  </wsdl:service>
</wsdl:definitions>
`;

export interface Example {
  name: string;
  about: string;
  files: TextFile[];
}
export const EXAMPLES: Example[] = [
  {
    name: 'An order in XML',
    about: 'A document with its schema, a stylesheet, house rules, a query and a data map to a JSON invoice.',
    files: [
      { name: 'order.xml', text: ORDER_XML },
      { name: 'order.xsd', text: ORDER_XSD },
      { name: 'order-page.xsl', text: ORDER_XSL },
      { name: 'order-rules.sch', text: ORDER_SCH },
      { name: 'bought.xq', text: ORDER_XQ },
      { name: 'invoice.json', text: INVOICE },
      { name: 'order-to-invoice.map.json', text: ORDER_MAP },
    ],
  },
  {
    name: 'Members in JSON',
    about: 'Data with the JSON Schema it has to fit.',
    files: [
      { name: 'members.json', text: MEMBERS },
      { name: 'members.schema.json', text: MEMBERS_SCHEMA },
    ],
  },
  { name: 'A web service', about: 'A WSDL file, for making and sending SOAP requests.', files: [{ name: 'clock.wsdl', text: CLOCK_WSDL }] },
];

/** The start of a new file of each kind. */
export const STARTS: { name: string; file: string; text: string }[] = [
  { name: 'XML', file: 'new.xml', text: '<?xml version="1.0" encoding="UTF-8"?>\n<root>\n  <item id="1">first</item>\n</root>\n' },
  { name: 'JSON', file: 'new.json', text: '{\n  "items": [\n    { "id": 1, "name": "first" }\n  ]\n}\n' },
  {
    name: 'XML Schema (XSD)',
    file: 'new.xsd',
    text: '<?xml version="1.0" encoding="UTF-8"?>\n<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" elementFormDefault="qualified">\n  <xs:element name="root">\n    <xs:complexType>\n      <xs:sequence>\n        <xs:element name="item" type="xs:string" maxOccurs="unbounded"/>\n      </xs:sequence>\n    </xs:complexType>\n  </xs:element>\n</xs:schema>\n',
  },
  {
    name: 'JSON Schema',
    file: 'new.schema.json',
    text: '{\n  "$schema": "https://json-schema.org/draft/2020-12/schema",\n  "title": "New",\n  "type": "object",\n  "properties": {\n    "name": { "type": "string" }\n  },\n  "required": ["name"]\n}\n',
  },
  {
    name: 'XSLT stylesheet',
    file: 'new.xsl',
    text: '<?xml version="1.0" encoding="UTF-8"?>\n<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">\n  <xsl:output method="xml" indent="yes"/>\n\n  <xsl:template match="/">\n    <result>\n      <xsl:apply-templates/>\n    </result>\n  </xsl:template>\n</xsl:stylesheet>\n',
  },
  { name: 'XQuery', file: 'new.xq', text: '(: Runs on the document chosen above the result. :)\nfor $x in //*\nreturn name($x)\n' },
  {
    name: 'Schematron rules',
    file: 'new.sch',
    text: '<?xml version="1.0" encoding="UTF-8"?>\n<sch:schema xmlns:sch="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2">\n  <sch:title>Rules</sch:title>\n  <sch:pattern>\n    <sch:rule context="*">\n      <sch:assert test="true()">Something is wrong with <sch:name/>.</sch:assert>\n    </sch:rule>\n  </sch:pattern>\n</sch:schema>\n',
  },
  {
    name: 'Data map',
    file: 'new.map.json',
    text: '{\n  "format": "benchtop-map",\n  "version": 1,\n  "source": { "kind": "xml", "file": "" },\n  "target": { "kind": "xml", "file": "" },\n  "rules": {}\n}\n',
  },
];
