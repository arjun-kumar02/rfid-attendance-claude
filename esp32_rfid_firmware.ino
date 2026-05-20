/*
 * ============================================================
 *  RFID Attendance System — ESP32 + RC522 Firmware
 *  Backend: Firebase Realtime Database (REST API)
 * 
 *  Hardware:
 *    - ESP32 (any variant: DevKit, WROOM, WROVER)
 *    - MFRC522 RFID Reader (SPI)
 * 
 *  MFRC522 to ESP32 Wiring:
 *    RC522 PIN   →   ESP32 GPIO
 *    ─────────────────────────
 *    SDA (SS)    →   GPIO 5
 *    SCK         →   GPIO 18
 *    MOSI        →   GPIO 23
 *    MISO        →   GPIO 19
 *    IRQ         →   Not connected
 *    GND         →   GND
 *    RST         →   GPIO 27
 *    3.3V        →   3.3V
 * 
 *  Optional:
 *    Buzzer      →   GPIO 2
 *    LED (Green) →   GPIO 4
 *    LED (Red)   →   GPIO 16
 * 
 *  Libraries Required (install via Arduino Library Manager):
 *    - MFRC522 by GithubCommunity
 *    - ArduinoJson by Benoit Blanchon
 *    - WiFiClientSecure (built-in with ESP32 core)
 * 
 *  ⚠ IMPORTANT: Fill in your WiFi credentials and Firebase
 *    config below before flashing.
 * ============================================================
 */

#include <SPI.h>
#include <MFRC522.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <time.h>

// ── Pin Definitions ──────────────────────────────────────────
#define SS_PIN    5
#define RST_PIN   27
#define BUZZER    2
#define LED_GREEN 4
#define LED_RED   16

// ── WiFi Config ───────────────────────────────────────────────
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

// ── Firebase Config ──────────────────────────────────────────
// Get these from Firebase Console → Project Settings
const char* FIREBASE_HOST = "YOUR_PROJECT_ID.firebaseio.com";
const char* FIREBASE_AUTH = "YOUR_DATABASE_SECRET_OR_TOKEN";
// OR use Firebase Realtime DB URL:
// https://YOUR_PROJECT_ID-default-rtdb.firebaseio.com

// ── NTP Config ───────────────────────────────────────────────
const char* NTP_SERVER   = "pool.ntp.org";
const long  GMT_OFFSET   = 19800;   // IST = UTC+5:30 = 19800 seconds
const int   DAYLIGHT_OFF = 0;

// ── Device ID (unique per device if using multiple readers) ───
const char* DEVICE_ID = "ESP32_RFID_01";

// ── Objects ──────────────────────────────────────────────────
MFRC522 mfrc522(SS_PIN, RST_PIN);
WiFiClientSecure secureClient;

// ── State ────────────────────────────────────────────────────
String lastUID = "";
unsigned long lastScanTime = 0;
const unsigned long SCAN_COOLDOWN = 3000; // 3 seconds between same card

// ─────────────────────────────────────────────────────────────
void setup() {
  Serial.begin(115200);
  Serial.println(F("\n╔══════════════════════════════╗"));
  Serial.println(F("║  RFID Attendance System v2   ║"));
  Serial.println(F("║  ESP32 + RC522 + Firebase    ║"));
  Serial.println(F("╚══════════════════════════════╝\n"));

  // GPIO setup
  pinMode(BUZZER, OUTPUT);
  pinMode(LED_GREEN, OUTPUT);
  pinMode(LED_RED, OUTPUT);
  startupBlink();

  // SPI and RFID
  SPI.begin();
  mfrc522.PCD_Init();
  mfrc522.PCD_SetAntennaGain(mfrc522.RxGain_max);
  Serial.println(F("✓ MFRC522 initialized"));

  // WiFi
  connectWiFi();

  // NTP Time Sync
  configTime(GMT_OFFSET, DAYLIGHT_OFF, NTP_SERVER);
  Serial.print(F("⏳ Syncing time..."));
  struct tm t;
  while (!getLocalTime(&t)) {
    Serial.print(".");
    delay(500);
  }
  Serial.println(F(" ✓"));
  printLocalTime();

  // Skip SSL certificate validation (acceptable for IoT projects)
  secureClient.setInsecure();

  Serial.println(F("\n══════════════════════════════"));
  Serial.println(F("  Ready — Tap your RFID card!"));
  Serial.println(F("══════════════════════════════\n"));
  beep(1, 200);
  ledOn(LED_GREEN, 500);
}

// ─────────────────────────────────────────────────────────────
void loop() {
  // Reconnect WiFi if dropped
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println(F("⚠ WiFi lost, reconnecting..."));
    connectWiFi();
  }

  // Check for new card
  if (!mfrc522.PICC_IsNewCardPresent()) return;
  if (!mfrc522.PICC_ReadCardSerial()) return;

  String uid = getCardUID();
  unsigned long now = millis();

  // Prevent duplicate rapid scans of same card
  if (uid == lastUID && (now - lastScanTime) < SCAN_COOLDOWN) {
    mfrc522.PICC_HaltA();
    mfrc522.PCD_StopCrypto1();
    return;
  }

  lastUID = uid;
  lastScanTime = now;

  Serial.println(F("────────────────────────────"));
  Serial.print(F("📛 Card UID: "));
  Serial.println(uid);

  beep(1, 100); // quick beep on read

  // Look up student in Firebase
  String studentData = fetchStudentByUID(uid);
  String studentName = "";
  String studentKey = "";

  if (studentData.length() > 0) {
    // Parse student info
    DynamicJsonDocument doc(512);
    deserializeJson(doc, studentData);
    if (doc.containsKey("name")) {
      studentName = doc["name"].as<String>();
      Serial.print(F("👤 Student: "));
      Serial.println(studentName);
    }
  } else {
    // Unknown card — add to pending_scans
    Serial.println(F("❓ Unknown card — saving to pending"));
    savePendingCard(uid);
    beep(2, 200); // double beep = unknown
    ledOn(LED_RED, 1000);
    return;
  }

  // Determine IN/OUT toggle
  String status = getToggleStatus(uid);

  // Log attendance
  bool success = logAttendance(uid, studentName, status);

  if (success) {
    Serial.print(F("✅ Logged: "));
    Serial.print(studentName.length() > 0 ? studentName : uid);
    Serial.print(F(" → "));
    Serial.println(status);
    beep(1, 300); // success beep
    ledOn(LED_GREEN, 1500);
  } else {
    Serial.println(F("❌ Failed to log attendance"));
    beep(3, 150); // error beeps
    ledOn(LED_RED, 1500);
  }

  mfrc522.PICC_HaltA();
  mfrc522.PCD_StopCrypto1();
  delay(500);
}

// ─────────────────────────────────────────────────────────────
//  Get Card UID as uppercase hex string
// ─────────────────────────────────────────────────────────────
String getCardUID() {
  String uid = "";
  for (byte i = 0; i < mfrc522.uid.size; i++) {
    if (mfrc522.uid.uidByte[i] < 0x10) uid += "0";
    uid += String(mfrc522.uid.uidByte[i], HEX);
  }
  uid.toUpperCase();
  return uid;
}

// ─────────────────────────────────────────────────────────────
//  Firebase: Fetch student by card_uid
//  Returns raw JSON of matching student node, or ""
// ─────────────────────────────────────────────────────────────
String fetchStudentByUID(String uid) {
  if (WiFi.status() != WL_CONNECTED) return "";

  String url = "https://" + String(FIREBASE_HOST) +
               "/students.json?orderBy=\"card_uid\"&equalTo=\"" + uid +
               "\"&auth=" + String(FIREBASE_AUTH);

  HTTPClient http;
  http.begin(secureClient, url);
  http.setTimeout(8000);
  int code = http.GET();

  if (code == 200) {
    String payload = http.getString();
    http.end();
    if (payload == "null" || payload == "{}") return "";
    // payload is {"KEY":{...student data...}}
    // Extract the first student object
    DynamicJsonDocument doc(1024);
    DeserializationError err = deserializeJson(doc, payload);
    if (err) return "";
    // Get first (and should be only) entry
    for (JsonPair p : doc.as<JsonObject>()) {
      String studentJson;
      serializeJson(p.value(), studentJson);
      return studentJson;
    }
  }
  http.end();
  return "";
}

// ─────────────────────────────────────────────────────────────
//  Firebase: Get toggle status (IN/OUT) based on last record
// ─────────────────────────────────────────────────────────────
String getToggleStatus(String uid) {
  if (WiFi.status() != WL_CONNECTED) return "IN";

  String url = "https://" + String(FIREBASE_HOST) +
               "/attendance.json?orderBy=\"card_uid\"&equalTo=\"" + uid +
               "\"&limitToLast=1&auth=" + String(FIREBASE_AUTH);

  HTTPClient http;
  http.begin(secureClient, url);
  http.setTimeout(8000);
  int code = http.GET();

  if (code == 200) {
    String payload = http.getString();
    http.end();
    if (payload == "null" || payload == "{}") return "IN";
    DynamicJsonDocument doc(512);
    if (deserializeJson(doc, payload)) return "IN";
    for (JsonPair p : doc.as<JsonObject>()) {
      const char* lastStatus = p.value()["status"] | "IN";
      return (strcmp(lastStatus, "IN") == 0) ? "OUT" : "IN";
    }
  }
  http.end();
  return "IN";
}

// ─────────────────────────────────────────────────────────────
//  Firebase: Log attendance record
// ─────────────────────────────────────────────────────────────
bool logAttendance(String uid, String studentName, String status) {
  if (WiFi.status() != WL_CONNECTED) return false;

  struct tm timeInfo;
  if (!getLocalTime(&timeInfo)) return false;

  // ISO-like timestamp string
  char timeStr[30];
  strftime(timeStr, sizeof(timeStr), "%Y-%m-%dT%H:%M:%S", &timeInfo);
  unsigned long long epochMs = (unsigned long long)mktime(&timeInfo) * 1000ULL;

  // Build JSON payload
  DynamicJsonDocument doc(512);
  doc["card_uid"]     = uid;
  doc["student_name"] = studentName;
  doc["status"]       = status;
  doc["timestamp"]    = (long long)epochMs;
  doc["time_str"]     = timeStr;
  doc["device_id"]    = DEVICE_ID;

  String payload;
  serializeJson(doc, payload);

  String url = "https://" + String(FIREBASE_HOST) +
               "/attendance.json?auth=" + String(FIREBASE_AUTH);

  HTTPClient http;
  http.begin(secureClient, url);
  http.addHeader("Content-Type", "application/json");
  http.setTimeout(8000);
  int code = http.POST(payload);
  bool ok = (code == 200 || code == 201);
  http.end();
  return ok;
}

// ─────────────────────────────────────────────────────────────
//  Firebase: Save unknown card to pending_scans
// ─────────────────────────────────────────────────────────────
bool savePendingCard(String uid) {
  if (WiFi.status() != WL_CONNECTED) return false;

  struct tm timeInfo;
  getLocalTime(&timeInfo);
  unsigned long long epochMs = (unsigned long long)mktime(&timeInfo) * 1000ULL;

  DynamicJsonDocument doc(256);
  doc["card_uid"]  = uid;
  doc["timestamp"] = (long long)epochMs;
  doc["device_id"] = DEVICE_ID;

  String payload;
  serializeJson(doc, payload);

  String url = "https://" + String(FIREBASE_HOST) +
               "/pending_scans.json?auth=" + String(FIREBASE_AUTH);

  HTTPClient http;
  http.begin(secureClient, url);
  http.addHeader("Content-Type", "application/json");
  http.setTimeout(8000);
  int code = http.POST(payload);
  bool ok = (code == 200 || code == 201);
  http.end();
  return ok;
}

// ─────────────────────────────────────────────────────────────
//  WiFi Connection
// ─────────────────────────────────────────────────────────────
void connectWiFi() {
  Serial.print(F("📶 Connecting to WiFi: "));
  Serial.println(WIFI_SSID);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  int tries = 0;
  while (WiFi.status() != WL_CONNECTED && tries < 30) {
    delay(500); Serial.print("."); tries++;
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.println(F("\n✓ WiFi connected"));
    Serial.print(F("  IP: ")); Serial.println(WiFi.localIP());
    Serial.print(F("  RSSI: ")); Serial.print(WiFi.RSSI()); Serial.println(F(" dBm"));
    ledOn(LED_GREEN, 300);
  } else {
    Serial.println(F("\n✗ WiFi failed — retrying in 10s"));
    ledOn(LED_RED, 1000);
    delay(10000);
    ESP.restart();
  }
}

// ─────────────────────────────────────────────────────────────
//  Helpers
// ─────────────────────────────────────────────────────────────
void beep(int times, int durationMs) {
  for (int i = 0; i < times; i++) {
    digitalWrite(BUZZER, HIGH);
    delay(durationMs);
    digitalWrite(BUZZER, LOW);
    if (i < times - 1) delay(100);
  }
}

void ledOn(int pin, int durationMs) {
  digitalWrite(pin, HIGH);
  delay(durationMs);
  digitalWrite(pin, LOW);
}

void startupBlink() {
  for (int i = 0; i < 3; i++) {
    digitalWrite(LED_GREEN, HIGH);
    digitalWrite(LED_RED, HIGH);
    delay(150);
    digitalWrite(LED_GREEN, LOW);
    digitalWrite(LED_RED, LOW);
    delay(150);
  }
}

void printLocalTime() {
  struct tm t;
  if (getLocalTime(&t)) {
    char buf[64];
    strftime(buf, sizeof(buf), "  %A, %d %b %Y  %H:%M:%S IST", &t);
    Serial.println(buf);
  }
}
