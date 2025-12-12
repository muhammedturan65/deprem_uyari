import sys
import time
import requests
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
import threading
import json
import os
from flask import Flask, render_template, jsonify

# Renkli çıktı
try:
    from colorama import init, Fore, Style
    init(autoreset=True)
except ImportError:
    class Fore: RED = ""; GREEN = ""; YELLOW = ""; CYAN = ""; MAGENTA = ""; BLUE = ""; RESET = ""
    class Style: BRIGHT = ""; RESET_ALL = ""

# ObsPy
try:
    from obspy import read
    from obspy.signal.trigger import classic_sta_lta
except ImportError:
    pass

# Telegram Config
try:
    import config
except ImportError:
    import config
except ImportError:
    config = None

# Sismik AI Modülü
try:
    import seismic_ai
except ImportError:
    seismic_ai = None
    print("Seismic AI modülü yüklenemedi.")

app = Flask(__name__)

# --- Ayarlar ve Sabitler ---
METADATA_URL = "http://eida.koeri.boun.edu.tr/fdsnws/station/1/query"
WAVEFORM_URL = "http://eida.koeri.boun.edu.tr/fdsnws/dataselect/1/query"
SUBSCRIBERS_FILE = 'subscribers.json'

SELECTED_STATIONS = ["YKBL", "ISK", "HRTX", "SILT", "MDNY", "EDC"] # Varsayılanlar
ALL_STATIONS_METADATA = {} # {code: {name: "", city: ""}}
CITY_STATIONS_MAP = {} # {city: [code1, code2]}

# STA/LTA Parametreleri
STA_LEN = 2.0 
LTA_LEN = 30.0
TRIGGER_ON = 4.0 
TRIGGER_OFF = 0.5 

latest_station_data = {code: {"value": 0, "timestamp": "-", "ratio": 0} for code in SELECTED_STATIONS}
active_alerts = []
last_alert_times = {} # {station_code: timestamp}
ALERT_COOLDOWN = 60

# --- Yardımcı Fonksiyonlar ---

def get_utc_now():
    if sys.version_info >= (3, 12):
        return datetime.now(timezone.utc)
    else:
        return datetime.utcnow()

def load_subscribers():
    if not os.path.exists(SUBSCRIBERS_FILE):
        return {}
    try:
        with open(SUBSCRIBERS_FILE, 'r') as f:
            return json.load(f)
    except:
        return {}

def save_subscribers(subs):
    with open(SUBSCRIBERS_FILE, 'w') as f:
        json.dump(subs, f, indent=4)

def parse_metadata():
    """Tüm istasyonları çekip şehirlerine göre haritalandırır."""
    global ALL_STATIONS_METADATA, CITY_STATIONS_MAP, SELECTED_STATIONS
    print(f"{Fore.BLUE}İstasyon metadataları çekiliyor...{Fore.RESET}")
    try:
        resp = requests.get(METADATA_URL, timeout=10)
        if resp.status_code != 200: return
        
        root = ET.fromstring(resp.content)
        ns = {'ns': 'http://www.fdsn.org/xml/station/1'}
        
        # XML namespace temizliği gerekebilir, basit tag araması yapalım
        stations = root.findall('.//{http://www.fdsn.org/xml/station/1}Station')
        
        for st in stations:
            code = st.get('code')
            site = st.find('{http://www.fdsn.org/xml/station/1}Site')
            name = site.find('{http://www.fdsn.org/xml/station/1}Name').text if site is not None else ""
            
            # Şehir Ayrıştırma (Basit Logic)
            city = "BILINMIYOR"
            upper_name = name.upper()
            
            # Örn: "YAKUPLU, BEYLIKDUZU, ISTANBUL, TURKIYE" -> ISTANBUL
            parts = upper_name.split(',')
            if len(parts) >= 2:
                candidate = parts[-2].strip()
                if candidate in ['TURKIYE', 'TURKEY']:
                     if len(parts) >= 3: candidate = parts[-3].strip()
                city = candidate.replace(' ', '')
            elif '-' in upper_name:
                city = upper_name.split('-')[-1].strip()

            # Temizlik
            city = ''.join([c for c in city if c.isalpha()])
            if len(city) < 3: city = "DIGER"

            ALL_STATIONS_METADATA[code] = {'name': name, 'city': city}
            
            if city not in CITY_STATIONS_MAP:
                CITY_STATIONS_MAP[city] = []
            CITY_STATIONS_MAP[city].append(code)
        
        print(f"{Fore.BLUE}Toplam {len(stations)} istasyon, {len(CITY_STATIONS_MAP)} şehir bulundu.{Fore.RESET}")
        
        # İlk başta hepsini izlemeye alırsak çok yük biner.
        # Sadece popüler şehirlerin istasyonlarını seçelim ya da sabit liste kalsın.
        # Şimdilik SELECTED_STATIONS sabit kalsın.

    except Exception as e:
        print(f"Metadata hatası: {e}")

# --- Telegram Bot ---

def send_telegram_msg(chat_id, text, keyboard=None):
    if not config or not getattr(config, 'ENABLE_TELEGRAM', False): return
    token = getattr(config, 'TELEGRAM_BOT_TOKEN', '')
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    payload = {"chat_id": chat_id, "text": text}
    if keyboard: payload['reply_markup'] = keyboard
    try:
        requests.post(url, json=payload, timeout=5)
    except: pass

# --- Sabitler: Bölge Haritası ---
REGIONS_MAP = {
    "MARMARA": ["ISTANBUL", "BURSA", "BALIKESIR", "CANAKKALE", "KOCAELI", "TEKIRDAG", "EDIRNE", "KIRKLARELI", "YALOVA", "SAKARYA", "BILECIK"],
    "EGE": ["IZMIR", "MANISA", "AYDIN", "DENIZLI", "MUGLA", "AFYONKARAHISAR", "KUTAHYA", "USAK"],
    "AKDENIZ": ["ANTALYA", "ADANA", "MERSIN", "HATAY", "ISPARTA", "BURDUR", "OSMANIYE", "KAHRAMANMARAS"],
    "IC ANADOLU": ["ANKARA", "KONYA", "ESKISEHIR", "KAYSERI", "SIVAS", "KIRIKKALE", "AKSARAY", "KARAMAN", "KIRSEHIR", "NIGDE", "NEVSEHIR", "YOZGAT", "CANKIRI"],
    "KARADENIZ": ["SAMSUN", "TRABZON", "ORDU", "RIZE", "GIRESUN", "AMASYA", "CORUM", "BOLU", "DUZCE", "ZONGULDAK", "KARABUK", "KASTAMONU", "SINOP", "BARTIN", "ARTVIN", "GUMUSHANE", "BAYBURT", "TOKAT"],
    "DOGU ANADOLU": ["ERZURUM", "MALATYA", "VAN", "ELAZIG", "ERZINCAN", "KARS", "AGRI", "IGDIR", "MUS", "BITLIS", "BINGOL", "HAKKARI", "SIRNAK", "TUNCELI", "ARDAHAN"],
    "GUNEYDOGU": ["GAZIANTEP", "SANLIURFA", "DIYARBAKIR", "MARDIN", "BATMAN", "ADIYAMAN", "SIIRT", "KILIS"]
}

def get_keyboard_regions():
    """Bölgeleri listeleyen klavye"""
    buttons = []
    row = []
    for region in REGIONS_MAP.keys():
        row.append({"text": region, "callback_data": f"REG_{region}"})
        if len(row) == 2:
            buttons.append(row)
            row = []
    if row: buttons.append(row)
    buttons.append([{"text": "🌍 Tüm Türkiye (Tümü)", "callback_data": "SUB_ALL"}])
    buttons.append([{"text": "❌ Abonelik İptal", "callback_data": "UNSUB"}])
    return {"inline_keyboard": buttons}

def get_keyboard_cities(region):
    """Bölgedeki şehirleri listeleyen klavye"""
    cities = REGIONS_MAP.get(region, [])
    buttons = []
    row = []
    for city in cities:
        # Şehirde aktif istasyon var mı kontrolü yapılabilir (CITY_STATIONS_MAP)
        # Şimdilik hepsini gösterelim
        row.append({"text": city, "callback_data": f"SUB_{city}"})
        if len(row) == 3: # Her satırda 3 şehir
            buttons.append(row)
            row = []
    if row: buttons.append(row)
    buttons.append([{"text": "🔙 Bölgelere Dön", "callback_data": "MAIN_MENU"}])
    return {"inline_keyboard": buttons}

def telegram_bot_loop():
    if not config or not getattr(config, 'ENABLE_TELEGRAM', False):
        print(f"{Fore.YELLOW}Telegram pasif (Config eksik veya kapalı).{Fore.RESET}")
        return

    token = getattr(config, 'TELEGRAM_BOT_TOKEN', '')
    if not token or "BURAYA" in token: return

    print(f"{Fore.MAGENTA}Telegram Bot Başlatıldı...{Fore.RESET}")
    offset = 0
    
    while True:
        try:
            url = f"https://api.telegram.org/bot{token}/getUpdates?offset={offset}&timeout=30"
            resp = requests.get(url, timeout=35)
            data = resp.json()
            
            if data.get('ok'):
                for result in data.get('result', []):
                    offset = result['update_id'] + 1
                    
                    # Mesaj Geldi
                    if 'message' in result:
                        msg = result['message']
                        chat_id = str(msg['chat']['id'])
                        text = msg.get('text', '')
                        
                        if text == '/start':
                            send_telegram_msg(chat_id, "👋 Merhaba! Hangi bölgedeki deprem bildirimlerini almak istersin?", get_keyboard_regions())
                        else:
                            send_telegram_msg(chat_id, "Menüyü görmek için /start yazın.")

                    # Butona Basıldı
                    elif 'callback_query' in result:
                        cb = result['callback_query']
                        chat_id = str(cb['from']['id'])
                        message_id = cb['message']['message_id']
                        data_cb = cb['data']
                        
                        # Cevap ver (bekleme ikonunu kaldır)
                        requests.post(f"https://api.telegram.org/bot{token}/answerCallbackQuery", json={"callback_query_id": cb['id']})

                        subs = load_subscribers()
                        
                        if data_cb == 'MAIN_MENU':
                             # Mesajı güncelle: Bölgeler
                             payload = {
                                 "chat_id": chat_id, 
                                 "message_id": message_id, 
                                 "text": "👋 Hangi bölgedeki bildirimleri almak istersin?", 
                                 "reply_markup": get_keyboard_regions()
                             }
                             requests.post(f"https://api.telegram.org/bot{token}/editMessageText", json=payload)

                        elif data_cb.startswith('REG_'):
                            region = data_cb.split('_')[1]
                            # Mesajı güncelle: Şehirler
                            payload = {
                                "chat_id": chat_id,
                                "message_id": message_id,
                                "text": f"📍 {region} Bölgesi - Şehir Seçimi:",
                                "reply_markup": get_keyboard_cities(region)
                            }
                            requests.post(f"https://api.telegram.org/bot{token}/editMessageText", json=payload)

                        elif data_cb.startswith('SUB_'):
                            city = data_cb.split('_')[1]
                            subs[chat_id] = city
                            save_subscribers(subs)
                            
                            sub_text = "Tüm Türkiye" if city == 'ALL' else city
                            send_telegram_msg(chat_id, f"✅ Kaydedildi! Tercihiniz: **{sub_text}**\nDeğiştirmek için /start yazın.")
                        
                        elif data_cb == 'UNSUB':
                            if chat_id in subs:
                                del subs[chat_id]
                                save_subscribers(subs)
                            send_telegram_msg(chat_id, "❌ Abonelik iptal edildi.")

        except Exception as e:
            # print(f"Telegram Loop Hatası: {e}")
            time.sleep(5)
        
        time.sleep(1)

def broadcast_alert(station_code, ratio, ai_summary=""):
    """Abonelere bildirim gönder"""
    subs = load_subscribers()
    if not subs: return
    
    st_meta = ALL_STATIONS_METADATA.get(station_code, {})
    city = st_meta.get('city', 'BILINMIYOR')
    name = st_meta.get('name', station_code)
    
    msg = f"🚨 **DEPREM UYARISI** 🚨\n\n" \
          f"📍 **İstasyon:** {name}\n" \
          f"🏢 **Şehir:** {city}\n" \
          f"📈 **Şiddet (STA/LTA):** {ratio:.1f}\n" \
          f"{ai_summary}\n\n" \
          f"⚠️ _Otomatik uyarıdır._"

    for chat_id, sub_city in subs.items():
        if sub_city == 'ALL' or sub_city == city:
             # Thread içinde yolla, bekletmesin
             threading.Thread(target=send_telegram_msg, args=(chat_id, msg)).start()

# --- Ana Döngü ---

def fetch_specific_station(station_code):
    try:
        now = get_utc_now()
        starttime = now - timedelta(seconds=180)
        
        params = {
            "network": "KO",
            "station": station_code,
            "channel": "HNE", 
            "starttime": starttime.strftime("%Y-%m-%dT%H:%M:%S"),
            "endtime": now.strftime("%Y-%m-%dT%H:%M:%S"),
            "format": "mseed",
            "nodata": "404" 
        }

        response = requests.get(WAVEFORM_URL, params=params, timeout=5)
        if response.status_code != 200: return

        st = read(BytesIO(response.content))
        if len(st) > 0:
            tr = st[0]
            tr.detrend("demean")
            tr.detrend("linear")
            tr.filter("bandpass", freqmin=0.5, freqmax=20.0)

            df = tr.stats.sampling_rate
            cft = classic_sta_lta(tr.data, int(STA_LEN * df), int(LTA_LEN * df))
            
            current_val = tr.data[-1]
            current_ratio = cft[-1] if len(cft) > 0 else 0
            
            latest_station_data[station_code] = {
                "value": float(current_val),
                "timestamp": tr.stats.endtime.datetime.strftime("%H:%M:%S"),
                "ratio": float(current_ratio)
            }

            # Alarm
            if current_ratio > TRIGGER_ON:
                now_ts = time.time()
                last_time = last_alert_times.get(station_code, 0)
                
                if now_ts - last_time > ALERT_COOLDOWN:
                    msg = f"{station_code} ({current_ratio:.1f})"
                    if not active_alerts:
                        print(f"{Fore.RED}!!! DEPREM TESPİT EDİLDİ !!! {msg}{Fore.RESET}")
                        
                        # --- AI Analizi ---
                        ai_summary = ""
                        if seismic_ai:
                             print(f"{Fore.CYAN}Gemini AI Analizi Başlatılıyor: {station_code}...{Fore.RESET}")
                             # Analiz
                             ai_result = seismic_ai.analyze_seismogram(tr.data, tr.stats.sampling_rate, station_code)
                             
                             if ai_result.get('is_earthquake'):
                                 confidence = ai_result.get('confidence', 0)
                                 summary = ai_result.get('summary', '')
                                 ai_summary = f"\n\n🤖 **Gemini AI Analizi**\n" \
                                              f"✅ Deprem İhtimali: %{confidence}\n" \
                                              f"ℹ️ {summary}"
                             else:
                                 ai_summary = f"\n\n🤖 **Gemini AI Analizi**\n" \
                                              f"⚠️ Gürültü Olabilir (%{ai_result.get('confidence',0)})\n" \
                                              f"ℹ️ {ai_result.get('summary', '')}"

                        # Bildirim verisini hazırla ama gönderme işini broadcast_alert yapsın
                        broadcast_alert(station_code, current_ratio, ai_summary) 
                    
                    active_alerts.append(msg)
                    if len(active_alerts) > 1: active_alerts.pop(0)
                    last_alert_times[station_code] = now_ts
            else:
                 if active_alerts and station_code in active_alerts[0]:
                     active_alerts.clear()

    except: pass

def background_monitoring_loop():
    print(f"{Fore.GREEN}STA/LTA İzleme servisi başlatıldı...{Fore.RESET}")
    while True:
        run_monitoring_cycle()
        time.sleep(2.0) 

@app.route('/')
def index():
    return render_template('index.html')

def run_monitoring_cycle():
    """Arka plan izleme döngüsünün tek bir adımı (Cron veya Thread için)"""
    with ThreadPoolExecutor(max_workers=len(SELECTED_STATIONS)) as executor:
        executor.map(fetch_specific_station, SELECTED_STATIONS)
    
    # Telegram Bot Polling (Cron modundaysa manuel tetikle)
    if not getattr(threading.current_thread(), "is_daemon", False):
       # Cron ile çağrıldıysa Telegram update'lerini de bir kez kontrol et
       # (Basit bir implementasyon, normalde webhook gerekir ama polling deneniyor)
       pass

@app.route('/cron')
def cron_trigger():
    """Uptime Robot gibi servisler tarafından çağrılacak endpoint"""
    try:
        run_monitoring_cycle()
        return jsonify({"status": "success", "message": "Monitoring cycle executed", "alerts": len(active_alerts)})
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 500

@app.route('/api/data')
def get_data():
    alert_msg = active_alerts[0] if active_alerts else None
    return jsonify({
        "stations": latest_station_data,
        "alert": bool(active_alerts),
        "alert_bg": alert_msg
    })

def main():
    print(f"{Style.BRIGHT}{Fore.CYAN}=== Kandilli Bot: Professional Mode (v3.0) ==={Style.RESET_ALL}")
    
    # Metadata Yükle
    threading.Thread(target=parse_metadata, daemon=True).start()
    
    # Telegram Bot Başlat
    threading.Thread(target=telegram_bot_loop, daemon=True).start()

    # İzleme Başlat
    monitor_thread = threading.Thread(target=background_monitoring_loop, daemon=True)
    monitor_thread.start()
    
    app.run(host='0.0.0.0', port=5000, debug=False)

if __name__ == "__main__":
    main()
