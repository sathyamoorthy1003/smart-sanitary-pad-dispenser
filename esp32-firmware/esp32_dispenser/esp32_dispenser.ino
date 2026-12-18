#include <Arduino.h>
#include <Wire.h>
#include <SPI.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <U8g2lib.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ILI9341.h>
#include <qrcode.h>
#include "mbedtls/md.h"
#include "time.h"
#include "config.h"

#ifndef ENA_PIN
#define ENA_PIN 25
#endif
#ifndef IN1_PIN
#define IN1_PIN 26
#endif
#ifndef IN2_PIN
#define IN2_PIN 27
#endif
#ifndef ENC_A
#define ENC_A 34
#endif
#ifndef ENC_B
#define ENC_B 35
#endif
#ifndef COUNTS_PER_REV
#define COUNTS_PER_REV 1320.0f
#endif
#ifndef ENC_INVERT
#define ENC_INVERT false
#endif
#ifndef DISPENSE_REVOLUTIONS
#define DISPENSE_REVOLUTIONS 1.0f
#endif
#ifndef DISPENSE_TARGET_RPM
#define DISPENSE_TARGET_RPM 100.0f
#endif

#ifndef USE_TFT_DISPLAY
#define USE_TFT_DISPLAY true
#endif
#ifndef TFT_CS
#define TFT_CS 5
#endif
#ifndef TFT_RST
#define TFT_RST 4
#endif
#ifndef TFT_DC
#define TFT_DC 2
#endif

#ifndef USE_IR_SENSORS
#define USE_IR_SENSORS false
#endif
#ifndef USE_LIMIT_SWITCH
#define USE_LIMIT_SWITCH false
#endif
#ifndef PIN_IR_MOVEMENT
#define PIN_IR_MOVEMENT 13
#endif
#ifndef PIN_IR_CHUTE
#define PIN_IR_CHUTE 16
#endif
#ifndef PIN_LIMIT_SWITCH
#define PIN_LIMIT_SWITCH 32
#endif
#ifndef PIN_STATUS_LED
#define PIN_STATUS_LED -1
#endif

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

#define PWM_FREQ      1000   // 1 kHz works better with L298N
#define PWM_RES       8
#define PWM_MAX       255
#define PWM_MIN       70     // minimum duty to overcome friction
#define KICK_PWM      255
#define KICK_MS       200
#define MOTOR_MAX_RPM 330.0f
#define SAMPLE_MS     100
#define DISPLAY_MS    250

#if USE_TFT_DISPLAY
Adafruit_ILI9341 tft(TFT_CS, TFT_DC, TFT_RST);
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
unsigned long displayRevertAtMs = 0;
bool motorBusy = false;
bool oledReady = false;
bool tftReady = false;
bool deviceIsActive = true;
int currentPriceInr = 0;
int currentRemainingStock = -1;
String currentQrUrl = String(OLED_FALLBACK_QR_URL);

// ---------------- MOTOR & PID STATE ----------------
volatile int32_t encCount = 0;
volatile uint8_t encState = 0;
portMUX_TYPE encMux = portMUX_INITIALIZER_UNLOCKED;

float Kp = 0.30f;
float Ki = 1.20f;
float Kd = 0.00f;

float targetRPM = DISPENSE_TARGET_RPM;
float currentRPM = 0.0f;
float integral = 0.0f;
float lastError = 0.0f;
int pwmOut = 0;
bool running = false;
uint32_t kickUntil = 0;

static const int8_t QEM[16] = {0, 1, -1, 0, -1, 0, 0, 1, 1, 0, 0, -1, 0, -1, 1, 0};

void IRAM_ATTR encoderISR() {
  uint8_t a = digitalRead(ENC_A);
  uint8_t b = digitalRead(ENC_B);
  encState = ((encState << 2) | (a << 1) | b) & 0x0F;
  portENTER_CRITICAL_ISR(&encMux);
  encCount += QEM[encState];
  portEXIT_CRITICAL_ISR(&encMux);
}

int32_t readEncoderCount() {
  int32_t c;
  portENTER_CRITICAL(&encMux);
  c = encCount;
  portEXIT_CRITICAL(&encMux);
  return c;
}

void pwmWrite(int duty) {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(ENA_PIN, duty);
#else
  ledcWrite(0, duty);
#endif
}

void motorForward(int duty) {
  digitalWrite(IN1_PIN, HIGH);
  digitalWrite(IN2_PIN, LOW);
  pwmWrite(duty);
}

void motorStop() {
  digitalWrite(IN1_PIN, LOW);
  digitalWrite(IN2_PIN, LOW);
  pwmWrite(0);
  running = false;
  pwmOut = 0;
}

void runPID(float dt) {
  if (targetRPM <= 0) {
    integral = 0;
    lastError = 0;
    currentRPM = 0;
    motorStop();
    return;
  }

  if (!running) {
    running = true;
    kickUntil = millis() + KICK_MS;
    integral = 0;
    lastError = 0;
  }

  if (millis() < kickUntil) {
    pwmOut = KICK_PWM;
    motorForward(pwmOut);
    return;
  }

  float error = targetRPM - currentRPM;
  integral += error * dt;
  float iLimit = (Ki > 0) ? (PWM_MAX / Ki) : 0;
  integral = constrain(integral, -iLimit, iLimit);

  float derivative = (error - lastError) / dt;
  lastError = error;

  float feedforward = (targetRPM / MOTOR_MAX_RPM) * PWM_MAX;
  float out = feedforward + Kp * error + Ki * integral + Kd * derivative;

  pwmOut = constrain((int)out, PWM_MIN, PWM_MAX);
  motorForward(pwmOut);
}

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

void drawDisplayStatus(const String& line1, const String& line2, const String& line3, uint16_t accentColor = ILI9341_CYAN) {
  if (oledReady) {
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

#if USE_TFT_DISPLAY
  if (tftReady) {
    tft.fillScreen(ILI9341_BLACK);
    tft.drawRect(8, 8, 304, 224, accentColor);
    tft.setTextSize(2);
    tft.setTextColor(accentColor);
    tft.setCursor(22, 34);
    tft.print(line1);
    tft.drawFastHLine(20, 62, 280, ILI9341_DARKGREY);

    tft.setTextSize(3);
    tft.setTextColor(ILI9341_WHITE);
    tft.setCursor(22, 92);
    tft.print(line2);

    tft.setTextSize(2);
    tft.setTextColor(ILI9341_LIGHTGREY);
    tft.setCursor(22, 156);
    tft.print(line3);
  }
#endif
}

void drawTftDispenseStaticUI(int32_t targetCounts) {
#if USE_TFT_DISPLAY
  if (!tftReady) return;
  tft.fillScreen(ILI9341_BLACK);
  tft.setTextSize(2);
  tft.setTextColor(ILI9341_CYAN);
  tft.setCursor(10, 10);
  tft.print("DISPENSING PRODUCT...");
  tft.drawFastHLine(0, 35, 320, ILI9341_DARKGREY);

  tft.setTextColor(ILI9341_WHITE);
  tft.setCursor(10, 52);  tft.print("Target RPM:");
  tft.setCursor(10, 86);  tft.print("Actual RPM:");
  tft.setCursor(10, 120); tft.print("PWM:");
  tft.setCursor(10, 154); tft.print("Counts:");

  char buf[24];
  snprintf(buf, sizeof(buf), "/ %ld", (long)targetCounts);
  tft.setTextColor(ILI9341_DARKGREY);
  tft.setCursor(215, 154);
  tft.print(buf);

  tft.drawRect(10, 194, 300, 22, ILI9341_WHITE);
#endif
}

void updateTftDispenseTelemetry(int32_t rotatedCounts, int32_t targetCounts) {
#if USE_TFT_DISPLAY
  if (!tftReady) return;
  char buf[16];
  tft.setTextSize(2);

  snprintf(buf, sizeof(buf), "%-6d", (int)targetRPM);
  tft.setTextColor(ILI9341_YELLOW, ILI9341_BLACK);
  tft.setCursor(170, 52);
  tft.print(buf);

  snprintf(buf, sizeof(buf), "%-7.1f", currentRPM);
  tft.setTextColor(ILI9341_GREEN, ILI9341_BLACK);
  tft.setCursor(170, 86);
  tft.print(buf);

  snprintf(buf, sizeof(buf), "%-4d", pwmOut);
  tft.setTextColor(ILI9341_ORANGE, ILI9341_BLACK);
  tft.setCursor(170, 120);
  tft.print(buf);

  snprintf(buf, sizeof(buf), "%-6ld", (long)rotatedCounts);
  tft.setTextColor(ILI9341_WHITE, ILI9341_BLACK);
  tft.setCursor(125, 154);
  tft.print(buf);

  int fillW = (targetCounts > 0) ? (int)((min(rotatedCounts, targetCounts) * 296L) / targetCounts) : 0;
  if (fillW > 0) {
    tft.fillRect(12, 196, fillW, 18, ILI9341_GREEN);
  }
#endif
}

void onQrCodeGenerated(esp_qrcode_handle_t qrcode) {
  int qrSize = esp_qrcode_get_size(qrcode);

  if (oledReady) {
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

#if USE_TFT_DISPLAY
  if (tftReady) {
    int maxArea = 188;
    int scale = max(1, (maxArea - 16) / qrSize);
    if (scale > 5) scale = 5;
    int qrPx = qrSize * scale;
    int margin = max(4, (192 - qrPx) / 2);
    if (margin > 12) margin = 12;
    int boxSize = qrPx + margin * 2;
    int boxX = 8;
    int boxY = 40 + (192 - boxSize) / 2;
    int qrX = boxX + margin;
    int qrY = boxY + margin;

    tft.fillRect(boxX, boxY, boxSize, boxSize, ILI9341_WHITE);
    for (int y = 0; y < qrSize; y++) {
      for (int x = 0; x < qrSize; x++) {
        if (esp_qrcode_get_module(qrcode, x, y)) {
          tft.fillRect(qrX + x * scale, qrY + y * scale, scale, scale, ILI9341_BLACK);
        }
      }
    }
  }
#endif
}

void drawQrScreen() {
  if (!oledReady && !tftReady) return;

  String qrPayload = currentQrUrl.length() > 0 ? currentQrUrl : String(OLED_FALLBACK_QR_URL);
  oledQrInfoX = 52;

  if (oledReady) {
    u8g2.clearBuffer();
    u8g2.setDrawColor(1);
  }

#if USE_TFT_DISPLAY
  if (tftReady) {
    tft.fillScreen(ILI9341_BLACK);
    tft.fillRect(0, 0, 320, 32, ILI9341_NAVY);
    tft.setTextSize(2);
    tft.setTextColor(ILI9341_WHITE);
    tft.setCursor(10, 8);
    tft.print("SANITARY PAD DISPENSER");
  }
#endif

  esp_qrcode_config_t cfg = ESP_QRCODE_CONFIG_DEFAULT();
  cfg.display_func = onQrCodeGenerated;
  cfg.max_qrcode_version = 7;
  cfg.qrcode_ecc_level = ESP_QRCODE_ECC_LOW;
  esp_qrcode_generate(&cfg, qrPayload.c_str());

  String priceStr = currentPriceInr > 0 ? (String("Rs ") + String(currentPriceInr)) : String("PAY");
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

  if (oledReady) {
    int infoX = oledQrInfoX;
    u8g2.setFont(u8g2_font_7x13B_tr);
    u8g2.drawStr(infoX, 14, DEVICE_CODE);

    u8g2.setFont(u8g2_font_9x15B_tr);
    u8g2.drawStr(infoX, 32, priceStr.c_str());

    u8g2.setFont(u8g2_font_6x10_tr);
    u8g2.drawStr(infoX, 46, "SCAN TO PAY");

    u8g2.setFont(u8g2_font_5x8_tr);
    u8g2.drawStr(infoX, 59, statusLine.c_str());
    u8g2.sendBuffer();
  }

#if USE_TFT_DISPLAY
  if (tftReady) {
    int infoX = 206;
    tft.setTextSize(2);
    tft.setTextColor(ILI9341_CYAN);
    tft.setCursor(infoX, 48);
    tft.print(DEVICE_CODE);

    tft.setTextSize(3);
    tft.setTextColor(ILI9341_YELLOW);
    tft.setCursor(infoX, 82);
    tft.print(priceStr);

    tft.setTextSize(2);
    tft.setTextColor(ILI9341_WHITE);
    tft.setCursor(infoX, 126);
    tft.print("SCAN QR");
    tft.setCursor(infoX, 148);
    tft.print("TO PAY");

    tft.setTextSize(1);
    tft.setTextColor(!deviceIsActive ? ILI9341_RED : (WiFi.status() == WL_CONNECTED ? ILI9341_GREEN : ILI9341_ORANGE));
    tft.setCursor(infoX, 186);
    tft.print(statusLine);

    tft.setTextColor(ILI9341_LIGHTGREY);
    tft.setCursor(infoX, 206);
    tft.print("Motor: Standby");
  }
#endif
}

void initDisplays() {
#if USE_TFT_DISPLAY
  tft.begin();
  tft.setRotation(1);
  tftReady = true;
  Serial.println("[TFT] Initialized ILI9341 320x240 display");
#endif

  Wire.begin(PIN_OLED_SDA, PIN_OLED_SCL);
  uint8_t addr7 = detectOledAddress7Bit();
  if (addr7 == 0) {
    Serial.println("[OLED] No I2C display found at 0x3C (0x78) or 0x3D (0x7A)");
    oledReady = false;
  } else {
    u8g2.setI2CAddress(addr7 * 2);
    u8g2.begin();
    u8g2.setContrast(255);
    oledReady = true;
    Serial.printf("[OLED] Initialized 1.3\" display at 7-bit 0x%02X (8-bit 0x%02X)\n", addr7, addr7 * 2);
  }

  drawDisplayStatus(DEVICE_CODE, "Booting...", "Connecting WiFi");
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

#if USE_IR_SENSORS
  if (digitalRead(PIN_IR_MOVEMENT) == LOW) {
    reportDispenseEvent(messageId, transactionId, "SENSOR_ERROR", false, false, false, "Movement IR sensor blocked before motor start");
    drawDisplayStatus("SENSOR ERR", "CHUTE BLOCKED", "CHECK SENSOR", ILI9341_RED);
    displayRevertAtMs = millis() + 5000;
    motorBusy = false;
    return;
  }
#endif

  drawDisplayStatus(DEVICE_CODE, "PAYMENT OK!", "Starting Motor...", ILI9341_GREEN);
  reportDispenseEvent(messageId, transactionId, "DISPENSING_STARTED", false, false, false, "L298N PID motor energized");

  int32_t targetCounts = max<int32_t>(100, (int32_t)lroundf(COUNTS_PER_REV * DISPENSE_REVOLUTIONS));
  int32_t startCount = readEncoderCount();
  int32_t lastSampleCount = startCount;
  int32_t rotatedCounts = 0;

  targetRPM = DISPENSE_TARGET_RPM;
  currentRPM = 0.0f;
  integral = 0.0f;
  lastError = 0.0f;
  pwmOut = 0;
  running = false;

  drawTftDispenseStaticUI(targetCounts);

  unsigned long startMs = millis();
  unsigned long lastSampleMs = startMs;
  unsigned long lastDisplayMs = 0;
  bool irMovementSeen = false;
  bool limitHit = false;
  bool leftHome = false;
  bool encoderComplete = false;

  // Kick-start & PID closed-loop motor rotation for 1 dispensing revolution
  runPID(SAMPLE_MS / 1000.0f);

  while (millis() - startMs < MOTOR_TIMEOUT_MS) {
    unsigned long now = millis();

    if (now - lastSampleMs >= SAMPLE_MS) {
      float dt = (now - lastSampleMs) / 1000.0f;
      lastSampleMs = now;

      int32_t count = readEncoderCount();
      int32_t delta = count - lastSampleCount;
      lastSampleCount = count;
      if (ENC_INVERT) delta = -delta;

      float rpmRaw = fabsf(((float)delta / COUNTS_PER_REV) / dt * 60.0f);
      currentRPM = 0.7f * currentRPM + 0.3f * rpmRaw;
      runPID(dt);
    }

    int32_t curCount = readEncoderCount();
    rotatedCounts = abs(curCount - startCount);

    if (now - lastDisplayMs >= DISPLAY_MS) {
      lastDisplayMs = now;
      updateTftDispenseTelemetry(rotatedCounts, targetCounts);
      Serial.printf("[MOTOR] Target=%.0f Actual=%.1f PWM=%d Counts=%ld/%ld\n",
                    targetRPM, currentRPM, pwmOut, (long)rotatedCounts, (long)targetCounts);
    }

#if USE_IR_SENSORS
    if (digitalRead(PIN_IR_MOVEMENT) == LOW) {
      irMovementSeen = true;
    }
#endif

#if USE_LIMIT_SWITCH
    int lim = digitalRead(PIN_LIMIT_SWITCH);
    if (lim == HIGH) {
      leftHome = true;
    } else if (leftHome && lim == LOW) {
      limitHit = true;
      break;
    }
#endif

    if (rotatedCounts >= targetCounts) {
      encoderComplete = true;
      break;
    }

    delay(10);
  }

  motorStop();
  updateTftDispenseTelemetry(rotatedCounts, targetCounts);
  Serial.printf("[MOTOR] Stopped. Rotated=%ld/%ld counts\n", (long)rotatedCounts, (long)targetCounts);

  if (!encoderComplete && !limitHit && !irMovementSeen) {
    String errMsg = String("Motor timeout (") + String(rotatedCounts) + "/" + String(targetCounts) + " encoder counts)";
    reportDispenseEvent(messageId, transactionId, "MOTOR_ERROR", false, false, false, errMsg);
    drawDisplayStatus("MOTOR ERROR", "INCOMPLETE ROT", "CONTACT ADMIN", ILI9341_RED);
    displayRevertAtMs = millis() + 5000;
    motorBusy = false;
    return;
  }

#if USE_IR_SENSORS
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
        limitHit || encoderComplete,
        "Product verified at collection chute");
    drawDisplayStatus("THANK YOU!", "COLLECT PAD", "FROM CHUTE", ILI9341_GREEN);
    displayRevertAtMs = millis() + 4500;
  } else if (irMovementSeen || encoderComplete) {
    reportDispenseEvent(
        messageId,
        transactionId,
        "COLLECTION_NOT_CONFIRMED",
        irMovementSeen,
        false,
        limitHit || encoderComplete,
        "Product dispensed off spiral; chute collection sensor not triggered");
    drawDisplayStatus("PAD DISPENSED", "CHECK CHUTE", "THANK YOU!", ILI9341_YELLOW);
    displayRevertAtMs = millis() + 4500;
  } else {
    reportDispenseEvent(
        messageId,
        transactionId,
        "DISPENSING_FAILED",
        false,
        false,
        limitHit || encoderComplete,
        "Motor ran but no product drop detected by IR sensors");
    drawDisplayStatus("DISPENSE ERR", "NO DROP SEEN", "CONTACT ADMIN", ILI9341_RED);
    displayRevertAtMs = millis() + 5000;
  }
#else
  // Encoder verified full revolution without IR sensors attached
  String detail = String("Motor completed revolution (") + String(rotatedCounts) + " encoder counts); IR chute sensor disabled";
  reportDispenseEvent(
      messageId,
      transactionId,
      "COLLECTION_NOT_CONFIRMED",
      false,
      false,
      true,
      detail);
  drawDisplayStatus("THANK YOU!", "COLLECT PAD", "DISPENSE DONE", ILI9341_GREEN);
  displayRevertAtMs = millis() + 4500;
#endif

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
  doc["irSensorOk"] = USE_IR_SENSORS ? (digitalRead(PIN_IR_MOVEMENT) == HIGH) : true;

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

      if (changed && !motorBusy && displayRevertAtMs == 0) {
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

  pinMode(IN1_PIN, OUTPUT);
  pinMode(IN2_PIN, OUTPUT);
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(ENA_PIN, PWM_FREQ, PWM_RES);
#else
  ledcSetup(0, PWM_FREQ, PWM_RES);
  ledcAttachPin(ENA_PIN, 0);
#endif
  motorStop();

  pinMode(ENC_A, INPUT);
  pinMode(ENC_B, INPUT);
  encState = (digitalRead(ENC_A) << 1) | digitalRead(ENC_B);
  attachInterrupt(digitalPinToInterrupt(ENC_A), encoderISR, CHANGE);
  attachInterrupt(digitalPinToInterrupt(ENC_B), encoderISR, CHANGE);

#if USE_IR_SENSORS
  pinMode(PIN_IR_MOVEMENT, INPUT_PULLUP);
  pinMode(PIN_IR_CHUTE, INPUT_PULLUP);
#endif
#if USE_LIMIT_SWITCH
  pinMode(PIN_LIMIT_SWITCH, INPUT_PULLUP);
#endif
#if PIN_STATUS_LED >= 0
  pinMode(PIN_STATUS_LED, OUTPUT);
#endif

  nvs.begin("spd_txns", false);
  initDisplays();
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
  if (displayRevertAtMs > 0 && now >= displayRevertAtMs && !motorBusy) {
    displayRevertAtMs = 0;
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

#if PIN_STATUS_LED >= 0
  digitalWrite(PIN_STATUS_LED, WiFi.status() == WL_CONNECTED ? HIGH : LOW);
#endif
  delay(20);
}
