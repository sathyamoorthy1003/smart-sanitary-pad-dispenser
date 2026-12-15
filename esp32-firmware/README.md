# ESP32 Sanitary Pad Dispenser Firmware

## Hardware Wiring (Default Pinout)

| ESP32 GPIO | Component | Notes |
|---|---|---|
| GPIO 26 | Motor Relay / MOSFET Driver | Active HIGH turns spiral motor ON |
| GPIO 25 | IR Movement Sensor (Drop Zone) | Input with pull-up; LOW when pad breaks beam |
| GPIO 27 | IR Chute Sensor (Collection Tray) | Input with pull-up; LOW when pad reaches tray |
| GPIO 32 | Limit Switch (Cam Home) | LOW when 1 full spiral revolution completes |
| GPIO 2  | Onboard Status LED | Lit when Wi-Fi connected |

## Setup & Provisioning

1. Register the dispenser in the **Admin Dashboard -> Device Management** (`SPD001`, etc.) and copy the one-time `clientKey`, `deviceSecret`, and `hmacSecret`.
2. Copy `include/config.h.example` to `include/config.h` and fill in your Wi-Fi, Backend URL, MQTT broker, and provisioned device credentials.
3. For production TLS, replace `espNetClient.setInsecure()` in `src/main.cpp` with `espNetClient.setCACert(ROOT_CA_PEM)`.
4. Build and flash using PlatformIO:
   ```bash
   pio run -t upload
   pio device monitor -b 115200
   ```

## Security & Idempotency

- Every dispensing command sent over MQTT or HTTPS is signed with **HMAC-SHA256** (`messageId|transactionId|deviceCode|expiresAt`) using the device's unique `hmacSecret`.
- Processed `transactionId` values are persisted to **ESP32 NVS Flash** (`Preferences`), guaranteeing a payment can never trigger a second motor cycle even across power resets.
- Motor activation alone never reports success: the firmware checks IR sensors and distinguishes `PRODUCT_DETECTED_AT_CHUTE`, `COLLECTION_NOT_CONFIRMED`, `DISPENSING_FAILED`, `MOTOR_ERROR`, and `SENSOR_ERROR`.
