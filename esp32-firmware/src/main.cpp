#include <Arduino.h>
#include <Wire.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <U8g2lib.h>
#include <qrcode.h>
#include "mbedtls/md.h"
#include "time.h"
#include "config.h"

#ifndef PIN_OLED_SDA
#define PIN_OLED_SDA 21
#endif
#ifndef PIN_OLED_SCL
#define PIN_OLED_SCL 22
#endif
#ifndef OLED_DRIVER_SH1106
#define OLED_DRIVER_SH1106 true
#endif
#ifndef OLED_FALLBACK_QR_URL
#define OLED_FALLBACK_QR_URL "https://smart-sanitary-pad-dispenser.vercel.app/pay/" DEVICE_CODE
#endif

#if OLED_DRIVER_SH1106
U8G2_SH1106_128X64_NONAME_F_HW_I2C u8g2(U8G2_R0, U8X8_PIN_NONE, PIN_OLED_SCL, PIN_OLED_SDA);
#else
U8G2_SSD1306_128X64_NONAME_F_HW_I2C u8g2(U8G2_R0, U8X8_PIN_NONE, PIN_OLED_SCL, PIN_OLED_SDA);
#endif

#if MQTT_USE_TLS
WiFiClientSecure espNetClient;
#else
WiFiClient espNetClient;
#endif

WiFiClientSecure sharedTlsClient;
PubSubClient mqttClient(espNetClient);
Preferences nvs;

unsigned long lastHeartbeatMs = 0;
unsigned long lastHttpsPollMs = 0;
unsigned long lastMqttAttemptMs = 0;
unsigned long lastWifiAttemptMs = 0;
unsigned long oledRevertAtMs = 0;
bool motorBusy = false;
bool oledReady = false;
bool deviceIsActive = true;
int currentPriceInr = 0;
int currentRemainingStock = -1;
String currentQrUrl = String(OLED_FALLBACK_QR_URL);

String topicCommand = String("dispenser/") + DEVICE_CODE + "/command";
String topicHeartbeat = String("dispenser/") + DEVICE_CODE + "/heartbeat";
String topicResult = String("dispenser/") + DEVICE_CODE + "/dispense-result";

int oledQrInfoX = 52;

uint8_t detectOledAddress7Bit() {
  const uint8_t candidates[2] = {0x3C, 0x3D};  // 0x78 / 0x7A in 8-bit notation
  for (int i = 0; i < 2; i++) {
    Wire.beginTransmission(candidates[i]);
    if (Wire.endTransmission() == 0) {
      return candidates[i];
    }
  }
  return 0;
}

void drawOledStatus(const String& line1, const String& line2, const String& line3) {
  if (!oledReady) return;
  u8g2.clearBuffer();
  u8g2.setDrawColor(1);
  u8g2.drawFrame(0, 0, 128, 64);
  u8g2.setFont(u8g2_font_7x13B_tr);
  u8g2.drawStr(8, 20, line1.c_str());
  u8g2.setFont(u8g2_font_7x13_tr);
  u8g2.drawStr(8, 38, line2.c_str());
  u8g2.setFont(u8g2_font_6x10_tr);
  u8g2.drawStr(8, 55, line3.c_str());
  u8g2.sendBuffer();
}

void onQrCodeGenerated(esp_qrcode_handle_t qrcode) {
  int qrSize = esp_qrcode_get_size(qrcode);
  uint8_t scale = (qrSize * 2 + 4 <= 64) ? 2 : 1;
  uint8_t qrPx = qrSize * scale;
  uint8_t margin = (scale == 2) ? 3 : ((qrPx <= 40) ? 6 : 4);
  uint8_t boxSize = qrPx + margin * 2;
  if (boxSize > 64) {
    margin = (64 - qrPx) / 2;
    boxSize = qrPx + margin * 2;
  }
  uint8_t boxX = (scale == 2) ? 0 : 2;
  uint8_t boxY = (64 - boxSize) / 2;
  uint8_t qrX = boxX + margin;
  uint8_t qrY = boxY + margin;

  // White quiet zone + black QR modules for reliable camera scanning
  u8g2.setDrawColor(1);
  u8g2.drawBox(boxX, boxY, boxSize, boxSize);
  u8g2.setDrawColor(0);
  for (int y = 0; y < qrSize; y++) {
    for (int x = 0; x < qrSize; x++) {
      if (esp_qrcode_get_module(qrcode, x, y)) {
        u8g2.drawBox(qrX + x * scale, qrY + y * scale, scale, scale);
      }
    }
  }
  u8g2.setDrawColor(1);
  oledQrInfoX = boxX + boxSize + 4;
}

void drawQrScreen() {
  if (!oledReady) return;

  String qrPayload = currentQrUrl.length() > 0 ? currentQrUrl : String(OLED_FALLBACK_QR_URL);
  oledQrInfoX = 52;

  u8g2.clearBuffer();
  u8g2.setDrawColor(1);

  esp_qrcode_config_t cfg = ESP_QRCODE_CONFIG_DEFAULT();
  cfg.display_func = onQrCodeGenerated;
  cfg.max_qrcode_version = 7;
  cfg.qrcode_ecc_level = ESP_QRCODE_ECC_LOW;
  esp_qrcode_generate(&cfg, qrPayload.c_str());

  int infoX = oledQrInfoX;
  u8g2.setFont(u8g2_font_7x13B_tr);
  u8g2.drawStr(infoX, 14, DEVICE_CODE);

  u8g2.setFont(u8g2_font_9x15B_tr);
  String priceStr = currentPriceInr > 0 ? (String("Rs ") + String(currentPriceInr)) : String("PAY");
  u8g2.drawStr(infoX, 32, priceStr.c_str());

  u8g2.setFont(u8g2_font_6x10_tr);
  u8g2.drawStr(infoX, 46, "SCAN TO PAY");

  u8g2.setFont(u8g2_font_5x8_tr);
  String statusLine;
  if (!deviceIsActive) {
    statusLine = "DISABLED";
  } else if (WiFi.status() != WL_CONNECTED) {
    statusLine = "WIFI CONNECTING";
  } else if (currentRemainingStock >= 0) {
    statusLine = String("STK:") + String(currentRemainingStock) + " ONLINE";
  } else {
    statusLine = "READY / ONLINE";
  }
  u8g2.drawStr(infoX, 59, statusLine.c_str());
  u8g2.sendBuffer();
}

void initOled() {
  Wire.begin(PIN_OLED_SDA, PIN_OLED_SCL);
  uint8_t addr7 = detectOledAddress7Bit();
  if (addr7 == 0) {
    Serial.println("[OLED] No I2C display found at 0x3C (0x78) or 0x3D (0x7A)");
    oledReady = false;
    return;
  }
  u8g2.setI2CAddress(addr7 * 2);
  u8g2.begin();
  u8g2.setContrast(255);
  oledReady = true;
  Serial.printf("[OLED] Initialized 1.3\" display at 7-bit 0x%02X (8-bit 0x%02X)\n", addr7, addr7 * 2);
  drawOledStatus(DEVICE_CODE, "Booting...", "Connecting WiFi");
}

// Compute lowercase hex HMAC-SHA256 using mbedTLS
String computeHmacSha256Hex(const String& secret, const String& payload) {
  byte hmacResult[32];
  mbedtls_md_context_t ctx;
  mbedtls_md_init(&ctx);
  mbedtls_md_setup(&ctx, mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), 1);
  mbedtls_md_hmac_starts(&ctx, reinterpret_cast<const unsigned char*>(secret.c_str()), secret.length());
  mbedtls_md_hmac_update(&ctx, reinterpret_cast<const unsigned char*>(payload.c_str()), payload.length());
  mbedtls_md_hmac_finish(&ctx, hmacResult);
  mbedtls_md_free(&ctx);

  String hexStr = "";
  hexStr.reserve(64);
  for (int i = 0; i < 32; i++) {
    char buf[3];
    snprintf(buf, sizeof(buf), "%02x", hmacResult[i]);
    hexStr += buf;
  }
  return hexStr;
}

bool constantTimeEquals(const String& a, const String& b) {
  if (a.length() != b.length()) return false;
  uint8_t diff = 0;
  for (size_t i = 0; i < a.length(); i++) {
    diff |= static_cast<uint8_t>(a[i]) ^ static_cast<uint8_t>(b[i]);
  }
  return diff == 0;
}

bool isTransactionProcessed(const String& transactionId) {
  String key = transactionId.substring(0, min((unsigned int)15, (unsigned int)transactionId.length()));
  return nvs.getBool(key.c_str(), false);
}

void markTransactionProcessed(const String& transactionId) {
  String key = transactionId.substring(0, min((unsigned int)15, (unsigned int)transactionId.length()));
  nvs.putBool(key.c_str(), true);
}

bool sendHttpsPost(const String& path, const String& jsonBody, String* outResp = nullptr) {
  if (WiFi.status() != WL_CONNECTED) return false;
  HTTPClient http;
  http.setTimeout(12000);
  http.setReuse(false);
  String url = String(BACKEND_BASE_URL) + path;
  if (url.startsWith("https://")) {
    sharedTlsClient.setInsecure();
    http.begin(sharedTlsClient, url);
  } else {
    http.begin(url);
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-device-code", DEVICE_CODE);
  http.addHeader("x-device-key", DEVICE_CLIENT_KEY);
  http.addHeader("x-device-secret", DEVICE_SECRET);

  int code = http.POST(jsonBody);
  Serial.printf("[HTTP] POST %s -> %d\n", path.c_str(), code);
  if (outResp && code > 0) {
    *outResp = http.getString();
  }
  if (code <= 0) {
    Serial.printf("[HTTP] Error: %s\n", http.errorToString(code).c_str());
  }
  http.end();
  return code >= 200 && code < 300;
}

void reportDispenseEvent(
    const String& messageId,
    const String& transactionId,
    const String& eventType,
    bool irMovementDetected,
    bool irChuteDetected,
    bool limitSwitchHit,
    const String& detail) {
  JsonDocument doc;
  doc["clientKey"] = DEVICE_CLIENT_KEY;
  doc["deviceSecret"] = DEVICE_SECRET;
  doc["messageId"] = messageId;
  doc["transactionId"] = transactionId;
  doc["eventType"] = eventType;
  doc["irMovementDetected"] = irMovementDetected;
  doc["irChuteDetected"] = irChuteDetected;
  doc["limitSwitchHit"] = limitSwitchHit;
  doc["detail"] = detail;

  String body;
  serializeJson(doc, body);

  if (mqttClient.connected()) {
    mqttClient.publish(topicResult.c_str(), body.c_str(), false);
  }
  sendHttpsPost("/api/esp32/dispense-feedback", body);
}

void executeAuthorizedDispense(JsonDocument& cmd) {
  String messageId = cmd["messageId"] | "";
  String transactionId = cmd["transactionId"] | "";
  String deviceCode = cmd["deviceCode"] | "";
  String expiresAt = cmd["expiresAt"] | "";
  String signature = cmd["signature"] | "";

  if (messageId.isEmpty() || transactionId.isEmpty() || deviceCode != DEVICE_CODE) {
    Serial.println("[SEC] Invalid command payload or deviceCode mismatch");
    return;
  }

  String canonical = messageId + "|" + transactionId + "|" + deviceCode + "|" + expiresAt;
  String expectedSig = computeHmacSha256Hex(DEVICE_HMAC_SECRET, canonical);
  if (!constantTimeEquals(expectedSig, signature)) {
    Serial.println("[SEC] Rejected unauthenticated dispensing command (signature mismatch)");
    return;
  }

  if (isTransactionProcessed(transactionId)) {
    Serial.println("[IDEMPOTENCY] Duplicate transaction ignored: " + transactionId);
    return;
  }

  if (motorBusy) {
    Serial.println("[MOTOR] Dispenser busy, skipping concurrent command");
    return;
  }

  motorBusy = true;
  markTransactionProcessed(transactionId);

  reportDispenseEvent(messageId, transactionId, "COMMAND_ACKNOWLEDGED", false, false, false, "Authorization verified on ESP32");

  if (digitalRead(PIN_IR_MOVEMENT) == LOW) {
    reportDispenseEvent(messageId, transactionId, "SENSOR_ERROR", false, false, false, "Movement IR sensor blocked before motor start");
    drawOledStatus("SENSOR ERR", "CHUTE BLOCKED", "CHECK SENSOR");
    oledRevertAtMs = millis() + 5000;
    motorBusy = false;
    return;
  }

  drawOledStatus(DEVICE_CODE, "PAYMENT OK!", "DISPENSING...");
  reportDispenseEvent(messageId, transactionId, "DISPENSING_STARTED", false, false, false, "Motor energized");

  digitalWrite(PIN_MOTOR_RELAY, HIGH);
  unsigned long startMs = millis();
  bool irMovementSeen = false;
  bool limitHit = false;
  bool leftHome = false;

  while (millis() - startMs < MOTOR_TIMEOUT_MS) {
    if (digitalRead(PIN_IR_MOVEMENT) == LOW) {
      irMovementSeen = true;
    }
    int lim = digitalRead(PIN_LIMIT_SWITCH);
    if (lim == HIGH) {
      leftHome = true;
    } else if (leftHome && lim == LOW) {
      limitHit = true;
      break;
    }
    delay(20);
  }
  digitalWrite(PIN_MOTOR_RELAY, LOW);

  if (!limitHit && !irMovementSeen) {
    reportDispenseEvent(messageId, transactionId, "MOTOR_ERROR", false, false, false, "Motor timeout without limit switch or product drop");
    drawOledStatus("MOTOR ERROR", "RETRY/CONTACT", "ADMIN");
    oledRevertAtMs = millis() + 5000;
    motorBusy = false;
    return;
  }

  unsigned long chuteStartMs = millis();
  bool irChuteSeen = false;
  while (millis() - chuteStartMs < CHUTE_WAIT_TIMEOUT_MS) {
    if (digitalRead(PIN_IR_MOVEMENT) == LOW) irMovementSeen = true;
    if (digitalRead(PIN_IR_CHUTE) == LOW) {
      irChuteSeen = true;
      break;
    }
    delay(30);
  }

  if (irChuteSeen) {
    reportDispenseEvent(
        messageId,
        transactionId,
        "PRODUCT_DETECTED_AT_CHUTE",
        true,
        true,
        limitHit,
        "Product verified at collection chute");
    drawOledStatus("THANK YOU!", "COLLECT PAD", "FROM CHUTE");
    oledRevertAtMs = millis() + 4500;
  } else if (irMovementSeen) {
    reportDispenseEvent(
        messageId,
        transactionId,
        "COLLECTION_NOT_CONFIRMED",
        true,
        false,
        limitHit,
        "Product dispensed off spiral; chute collection sensor not triggered");
    drawOledStatus("PAD DISPENSED", "CHECK CHUTE", "THANK YOU!");
    oledRevertAtMs = millis() + 4500;
  } else {
    reportDispenseEvent(
        messageId,
        transactionId,
        "DISPENSING_FAILED",
        false,
        false,
        limitHit,
        "Motor ran but no product drop detected by IR sensors");
    drawOledStatus("DISPENSE ERR", "NO DROP SEEN", "CONTACT ADMIN");
    oledRevertAtMs = millis() + 5000;
  }

  motorBusy = false;
}

void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  String raw;
  raw.reserve(length);
  for (unsigned int i = 0; i < length; i++) {
    raw += static_cast<char>(payload[i]);
  }
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, raw);
  if (err) {
    Serial.println("[MQTT] JSON parse error");
    return;
  }
  executeAuthorizedDispense(doc);
}

void connectWifiSimple() {
  Serial.println();
  Serial.printf("[WIFI] Connecting to %s...\n", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long startMs = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - startMs < 20000)) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("[WIFI] Connected Successfully!");
    Serial.print("[WIFI] IP Address: ");
    Serial.println(WiFi.localIP());
    Serial.printf("[WIFI] Signal Strength: %d dBm\n", WiFi.RSSI());
  } else {
    Serial.println("[WIFI] Initial connect timed out; loop() will reconnect.");
  }
}

void ensureWifiConnected() {
  if (WiFi.status() == WL_CONNECTED) return;
  unsigned long now = millis();
  if (now - lastWifiAttemptMs < 5000) return;
  lastWifiAttemptMs = now;
  Serial.println("[WIFI] Disconnected! Reconnecting...");
  WiFi.reconnect();
}

void ensureMqttConnected() {
  if (strlen(MQTT_HOST) == 0) return;
  if (mqttClient.connected() || WiFi.status() != WL_CONNECTED) return;
  unsigned long now = millis();
  if (now - lastMqttAttemptMs < 15000) return;
  lastMqttAttemptMs = now;

  String clientId = String("spd_") + DEVICE_CODE + "_" + String(random(0xffff), HEX);
  Serial.printf("[MQTT] Connecting to %s:%d...\n", MQTT_HOST, MQTT_PORT);
  bool ok = strlen(MQTT_USERNAME) > 0
                ? mqttClient.connect(clientId.c_str(), MQTT_USERNAME, MQTT_PASSWORD)
                : mqttClient.connect(clientId.c_str());
  if (ok) {
    mqttClient.subscribe(topicCommand.c_str(), 1);
    Serial.println("[MQTT] Subscribed to " + topicCommand);
  } else {
    Serial.printf("[MQTT] Connect failed, rc=%d\n", mqttClient.state());
  }
}

void sendHeartbeat() {
  if (WiFi.status() != WL_CONNECTED) return;
  JsonDocument doc;
  doc["clientKey"] = DEVICE_CLIENT_KEY;
  doc["deviceSecret"] = DEVICE_SECRET;
  doc["wifiSsid"] = WiFi.SSID();
  doc["wifiRssi"] = WiFi.RSSI();
  doc["firmwareVersion"] = FIRMWARE_VERSION;
  doc["uptimeSeconds"] = millis() / 1000;
  doc["freeHeapBytes"] = ESP.getFreeHeap();
  doc["motorHealthOk"] = true;
  doc["irSensorOk"] = (digitalRead(PIN_IR_MOVEMENT) == HIGH);

  String body;
  serializeJson(doc, body);

  if (mqttClient.connected()) {
    mqttClient.publish(topicHeartbeat.c_str(), body.c_str(), false);
  }
  String resp;
  if (sendHttpsPost("/api/esp32/heartbeat", body, &resp)) {
    JsonDocument rdoc;
    if (!deserializeJson(rdoc, resp)) {
      String newQr = rdoc["qrUrl"] | currentQrUrl;
      int newPriceInr = rdoc["priceInr"] | currentPriceInr;
      int newStock = rdoc["remainingStock"].isNull() ? -1 : (int)rdoc["remainingStock"];
      bool newActive = rdoc["isActive"] | true;

      bool changed = (newQr != currentQrUrl) || (newPriceInr != currentPriceInr) ||
                     (newStock != currentRemainingStock) || (newActive != deviceIsActive);
      currentQrUrl = newQr;
      currentPriceInr = newPriceInr;
      currentRemainingStock = newStock;
      deviceIsActive = newActive;

      if (changed && !motorBusy && oledRevertAtMs == 0) {
        drawQrScreen();
      }
    }
  }
}

void pollPendingCommandsHttps() {
  if (WiFi.status() != WL_CONNECTED || motorBusy) return;
  HTTPClient http;
  http.setTimeout(12000);
  http.setReuse(false);
  String url = String(BACKEND_BASE_URL) + "/api/esp32/commands/pending";
  if (url.startsWith("https://")) {
    sharedTlsClient.setInsecure();
    http.begin(sharedTlsClient, url);
  } else {
    http.begin(url);
  }
  http.addHeader("x-device-code", DEVICE_CODE);
  http.addHeader("x-device-key", DEVICE_CLIENT_KEY);
  http.addHeader("x-device-secret", DEVICE_SECRET);

  int code = http.GET();
  if (code == 200) {
    String resp = http.getString();
    JsonDocument doc;
    if (!deserializeJson(doc, resp)) {
      JsonArray commands = doc["commands"].as<JsonArray>();
      for (JsonVariant item : commands) {
        JsonDocument single;
        single.set(item);
        executeAuthorizedDispense(single);
      }
    }
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.println("\n=== Smart Sanitary Pad Dispenser ESP32 Booting ===");
  pinMode(PIN_MOTOR_RELAY, OUTPUT);
  digitalWrite(PIN_MOTOR_RELAY, LOW);
  pinMode(PIN_IR_MOVEMENT, INPUT_PULLUP);
  pinMode(PIN_IR_CHUTE, INPUT_PULLUP);
  pinMode(PIN_LIMIT_SWITCH, INPUT_PULLUP);
  pinMode(PIN_STATUS_LED, OUTPUT);

  nvs.begin("spd_txns", false);
  initOled();
  connectWifiSimple();
  drawQrScreen();
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");

#if MQTT_USE_TLS
  espNetClient.setInsecure();
#endif
  mqttClient.setBufferSize(1024);
  mqttClient.setKeepAlive(30);
  mqttClient.setServer(MQTT_HOST, MQTT_PORT);
  mqttClient.setCallback(onMqttMessage);

  if (WiFi.status() == WL_CONNECTED) {
    sendHeartbeat();
    lastHeartbeatMs = millis();
  }
}

void loop() {
  ensureWifiConnected();
  ensureMqttConnected();
  mqttClient.loop();

  unsigned long now = millis();
  if (oledRevertAtMs > 0 && now >= oledRevertAtMs && !motorBusy) {
    oledRevertAtMs = 0;
    drawQrScreen();
  }

  if (WiFi.status() == WL_CONNECTED && (now - lastHeartbeatMs >= HEARTBEAT_INTERVAL_MS)) {
    lastHeartbeatMs = now;
    sendHeartbeat();
  }

  // Poll HTTPS every 15s when MQTT is connected (or every HTTPS_POLL_INTERVAL_MS if MQTT is down)
  unsigned long pollInterval = mqttClient.connected() ? 15000UL : HTTPS_POLL_INTERVAL_MS;
  if (WiFi.status() == WL_CONNECTED && (now - lastHttpsPollMs >= pollInterval)) {
    lastHttpsPollMs = now;
    pollPendingCommandsHttps();
  }

  digitalWrite(PIN_STATUS_LED, WiFi.status() == WL_CONNECTED ? HIGH : LOW);
  delay(20);
}
