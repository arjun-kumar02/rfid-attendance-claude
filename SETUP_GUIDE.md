# RFID Attendance System — Setup Guide
## ESP32 + RC522 + Firebase (V2.0)

---

## 📁 File Structure

```
rfid-attendance/
├── index.html               ← Main web dashboard
├── style.css                ← Styling
├── app.js                   ← Firebase logic (JS)
├── esp32_rfid_firmware.ino  ← ESP32 Arduino code
└── SETUP_GUIDE.md           ← This file
```

---

## STEP 1 — Firebase Setup

1. Go to [https://console.firebase.google.com](https://console.firebase.google.com)
2. Click **Add project** → name it (e.g. `rfid-attendance`)
3. Disable Google Analytics (optional) → **Create project**

### 1a — Enable Authentication
- Left sidebar → **Authentication** → **Get started**
- **Sign-in method** tab → Enable **Email/Password**
- **Users** tab → **Add user**
  - Email: `admin@rfid.com`
  - Password: `Admin@1234` (change this!)

### 1b — Enable Realtime Database
- Left sidebar → **Realtime Database** → **Create database**
- Choose your region → Start in **test mode** (you'll secure it later)
- Copy your database URL: `https://YOUR_PROJECT_ID-default-rtdb.firebaseio.com`

### 1c — Database Rules (for production)
Go to **Realtime Database → Rules** and paste:
```json
{
  "rules": {
    ".read": "auth != null",
    ".write": "auth != null",
    "attendance": {
      ".indexOn": ["card_uid", "timestamp"]
    },
    "students": {
      ".indexOn": ["card_uid"]
    }
  }
}
```

### 1d — Get your Firebase config
- Project Settings (gear icon) → **General** → scroll to **Your apps**
- Click **</>** (Web) → Register app → Copy config object

It looks like:
```js
const firebaseConfig = {
  apiKey: "AIzaSy...",
  authDomain: "your-project.firebaseapp.com",
  projectId: "your-project",
  databaseURL: "https://your-project-default-rtdb.firebaseio.com",
  ...
};
```

### 1e — Database Secret (for ESP32)
- Project Settings → **Service accounts** → **Database secrets**
- Click **Show** next to the secret → copy it
- This goes in the `.ino` file as `FIREBASE_AUTH`

---

## STEP 2 — Web Dashboard Setup

### Option A: Local (no server needed)
1. Open `index.html` in any modern browser
2. Login with demo credentials: `admin@rfid.com` / `Admin@1234`
3. Go to **Settings** → paste your Firebase config values → **Save & Reconnect**
4. Now login again with your Firebase auth credentials

### Option B: Host on Firebase Hosting (recommended)
```bash
npm install -g firebase-tools
firebase login
firebase init hosting
# Select your project, set public dir to "."
firebase deploy
```
Your dashboard will be live at `https://your-project.web.app`

---

## STEP 3 — ESP32 Firmware Setup

### Hardware Wiring

| RC522 Pin | ESP32 GPIO |
|-----------|-----------|
| SDA (SS)  | GPIO 5    |
| SCK       | GPIO 18   |
| MOSI      | GPIO 23   |
| MISO      | GPIO 19   |
| RST       | GPIO 27   |
| GND       | GND       |
| 3.3V      | 3.3V      |

| Component  | ESP32 GPIO |
|------------|-----------|
| Buzzer (+) | GPIO 2    |
| LED Green  | GPIO 4    |
| LED Red    | GPIO 16   |

> ⚠️ The RC522 runs on **3.3V only** — never connect to 5V!

### Install Arduino Libraries
In Arduino IDE → Tools → Manage Libraries:
1. Search **MFRC522** → install by GithubCommunity
2. Search **ArduinoJson** → install by Benoit Blanchon (v6.x)

### Install ESP32 Board
- File → Preferences → Additional Boards Manager URLs:  
  `https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json`
- Tools → Board → Boards Manager → search **esp32** → install by Espressif

### Edit the firmware
Open `esp32_rfid_firmware.ino` and fill in:
```cpp
const char* WIFI_SSID     = "Your_WiFi_Name";
const char* WIFI_PASSWORD = "Your_WiFi_Password";
const char* FIREBASE_HOST = "your-project-default-rtdb.firebaseio.com";
const char* FIREBASE_AUTH = "your-database-secret";
```

### Upload
- Board: **ESP32 Dev Module**
- Upload speed: **115200**
- Port: your COM port
- Click **Upload**

---

## STEP 4 — Firebase Database Structure

The system uses this tree:

```
rfid-attendance-db/
├── students/
│   └── {auto-key}/
│       ├── name: "Arjun Sharma"
│       ├── student_id: "STU2024001"
│       ├── card_uid: "A1B2C3D4"
│       ├── department: "Computer Science"
│       ├── email: "arjun@example.com"
│       └── registered_at: 1716123456789
│
├── attendance/
│   └── {auto-key}/
│       ├── card_uid: "A1B2C3D4"
│       ├── student_name: "Arjun Sharma"
│       ├── status: "IN"  ← or "OUT"
│       ├── timestamp: 1716123456789
│       ├── time_str: "2024-05-19T09:15:00"
│       └── device_id: "ESP32_RFID_01"
│
└── pending_scans/
    └── {auto-key}/
        ├── card_uid: "UNKNOWN1"
        ├── timestamp: 1716123456789
        └── device_id: "ESP32_RFID_01"
```

---

## Dashboard Features

| Feature | Description |
|---------|-------------|
| 📊 Dashboard | Real-time stats, recent scans, weekly chart |
| 👥 Students | Register, edit, delete students |
| 📋 Attendance | Full log with date filter + CSV export |
| 🪪 Register Card | Link RFID UIDs to students |
| ⬡ Pending Scans | Unknown cards appear here for quick registration |
| 📈 Reports | Date-range report with attendance rate per student |
| ⚙️ Settings | Firebase config, institution name |

---

## How It Works (Flow)

```
1. Student taps RFID card on RC522
2. ESP32 reads card UID
3. ESP32 queries Firebase: Is this UID registered?
   ├─ YES: Check last status → toggle IN/OUT → log attendance
   └─ NO:  Save to pending_scans (visible in dashboard)
4. Web dashboard updates in real-time via Firebase listeners
5. Admin can register new cards from the "Register Card" page
```

---

## Troubleshooting

| Problem | Solution |
|---------|----------|
| Card not reading | Check SPI wiring, ensure 3.3V power |
| WiFi not connecting | Verify SSID/password, 2.4GHz only (no 5GHz) |
| Firebase 401 errors | Check FIREBASE_AUTH (database secret) |
| Firebase 400 errors | Add `.indexOn` rules to database |
| Dashboard not updating | Check Firebase config in Settings page |
| Unknown card always | Student not registered — use "Register Card" |

---

## Security Notes

- Change default admin password after first login
- Use Firebase Authentication rules (not just database secret) in production
- Enable HTTPS if self-hosting
- Rotate database secrets periodically

---

*Built for ESP32 + MFRC522 + Firebase Realtime Database*  
*Compatible with Arduino IDE 2.x and PlatformIO*
