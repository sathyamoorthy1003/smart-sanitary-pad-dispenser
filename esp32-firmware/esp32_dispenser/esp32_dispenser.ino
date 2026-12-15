#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include "mbedtls/md.h"
#include "time.h"
#include "config.h"

#if MQTT_USE_TLS
WiFiClientSecure espNetClient;
#else
WiFiClient espNetClient;
#endif

PubSubClient mqttClient(espNetClient);
Preferences nvs;

unsigned long lastHeartbeatMs = 0;
unsigned long lastHttpsPollMs = 0;
unsigned long lastMqttAttemptMs = 0;
bool motorBusy = false;

String topicCommand = String("dispenser/") + DEVICE_CODE + "/command";
String topicHeartbeat = String("dispenser/") + DEVICE_CODE + "/heartbeat";
String topicResult = String("dispenser/") + DEVICE_CODE + "/dispense-result";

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

// Check & record processed transactionId in NVS flash so reboots never re-dispense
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
  http.setTimeout(5000);
  String url = String(BACKEND_BASE_URL) + path;
  WiFiClientSecure tlsClient;
  bool useTls = url.startsWith("https://");
  if (useTls) {
    tlsClient.setInsecure();
    http.begin(tlsClient, url);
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

  // 1. Verify HMAC-SHA256 signature from cloud backend
  String canonical = messageId + "|" + transactionId + "|" + deviceCode + "|" + expiresAt;
  String expectedSig = computeHmacSha256Hex(DEVICE_HMAC_SECRET, canonical);
  if (!constantTimeEquals(expectedSig, signature)) {
    Serial.println("[SEC] Rejected unauthenticated dispensing command (signature mismatch)");
    return;
  }

  // 2. Idempotency check against NVS flash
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

  // Pre-check IR sensors (both should be HIGH/unblocked at idle)
  if (digitalRead(PIN_IR_MOVEMENT) == LOW) {
    reportDispenseEvent(messageId, transactionId, "SENSOR_ERROR", false, false, false, "Movement IR sensor blocked before motor start");
    motorBusy = false;
    return;
  }

  reportDispenseEvent(messageId, transactionId, "DISPENSING_STARTED", false, false, false, "Motor energized");

  // 3. Run spiral motor until limit switch completes 1 revolution or timeout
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
    motorBusy = false;
    return;
  }

  // 4. Wait briefly for chute IR sensor confirmation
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
  } else if (irMovementSeen) {
    reportDispenseEvent(
        messageId,
        transactionId,
        "COLLECTION_NOT_CONFIRMED",
        true,
        false,
        limitHit,
        "Product dispensed off spiral; chute collection sensor not triggered");
  } else {
    reportDispenseEvent(
        messageId,
        transactionId,
        "DISPENSING_FAILED",
        false,
        false,
        limitHit,
        "Motor ran but no product drop detected by IR sensors");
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

void onWiFiEvent(WiFiEvent_t event, WiFiEventInfo_t info) {
  if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    Serial.printf("\n[WIFI-EVT] Disconnected, reason=%d\n", info.wifi_sta_disconnected.reason);
  } else if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    Serial.print("\n[WIFI-EVT] Got IP: ");
    Serial.println(WiFi.localIP());
  }
}

void ensureWifiConnected() {
  if (WiFi.status() == WL_CONNECTED) return;
  static unsigned long lastAttemptMs = 0;
  static bool initialized = false;
  unsigned long now = millis();
  if (lastAttemptMs != 0 && now - lastAttemptMs < 20000) return;
  lastAttemptMs = now;

  if (!initialized) {
    initialized = true;
    WiFi.onEvent(onWiFiEvent);
    WiFi.persistent(false);
    WiFi.mode(WIFI_STA);
    WiFi.setSleep(false);
    int n = WiFi.scanNetworks();
    Serial.printf("[WIFI] Found %d 2.4GHz networks:\n", n);
    for (int i = 0; i < min(n, 8); i++) {
      Serial.printf("  - %s (RSSI: %d, Enc: %d)\n", WiFi.SSID(i).c_str(), WiFi.RSSI(i), WiFi.encryptionType(i));
    }
    WiFi.scanDelete();
  }

  Serial.print("[WIFI] Connecting to ");
  Serial.println(WIFI_SSID);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  int tries = 0;
  while (WiFi.status() != WL_CONNECTED && tries < 30) {
    delay(500);
    Serial.print(".");
    tries++;
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("[WIFI] Connected! IP: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.printf("[WIFI] Connection failed (status=%d), will retry in 20s...\n", WiFi.status());
  }
}

void ensureMqttConnected() {
  if (mqttClient.connected() || WiFi.status() != WL_CONNECTED) return;
  unsigned long now = millis();
  if (now - lastMqttAttemptMs < 10000) return;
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
  sendHttpsPost("/api/esp32/heartbeat", body);
}

void pollPendingCommandsHttps() {
  if (WiFi.status() != WL_CONNECTED || motorBusy) return;
  HTTPClient http;
  http.setTimeout(4000);
  String url = String(BACKEND_BASE_URL) + "/api/esp32/commands/pending";
  WiFiClientSecure tlsClient;
  if (url.startsWith("https://")) {
    tlsClient.setInsecure();
    http.begin(tlsClient, url);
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
  ensureWifiConnected();
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");

#if MQTT_USE_TLS
  espNetClient.setInsecure();
#endif
  mqttClient.setBufferSize(1024);
  mqttClient.setServer(MQTT_HOST, MQTT_PORT);
  mqttClient.setCallback(onMqttMessage);

  sendHeartbeat();
}

void loop() {
  ensureWifiConnected();
  ensureMqttConnected();
  mqttClient.loop();

  unsigned long now = millis();
  if (now - lastHeartbeatMs >= HEARTBEAT_INTERVAL_MS) {
    lastHeartbeatMs = now;
    sendHeartbeat();
  }

  if (now - lastHttpsPollMs >= HTTPS_POLL_INTERVAL_MS) {
    lastHttpsPollMs = now;
    pollPendingCommandsHttps();
  }

  digitalWrite(PIN_STATUS_LED, WiFi.status() == WL_CONNECTED ? HIGH : LOW);
  delay(20);
}
