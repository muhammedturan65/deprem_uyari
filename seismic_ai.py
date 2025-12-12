import google.generativeai as genai
import matplotlib.pyplot as plt
import io
import config
import json
from obspy import Trace

# API Konfigürasyonu
try:
    genai.configure(api_key=config.GEMINI_API_KEY)
except Exception as e:
    print(f"Gemini API Config Hatası: {e}")

def analyze_seismogram(trace_data, sample_rate, station_code):
    """
    Sismik veriyi görselleştirir ve Gemini'ye analiz ettirir.
    """
    if not config.GEMINI_API_KEY:
        return {"is_earthquake": False, "confidence": 0, "summary": "API Key eksik."}

    try:
        # 1. Grafiği Çiz (Matplotlib - Docker'da sorunsuz çalışır)
        plt.figure(figsize=(10, 4))
        # Basit bir zaman ekseni
        times = [i / sample_rate for i in range(len(trace_data))]
        plt.plot(times, trace_data, color='blue', linewidth=0.8)
        plt.title(f"Seismic Event - {station_code}")
        plt.xlabel("Time (s)")
        plt.ylabel("Amplitude")
        plt.grid(True, alpha=0.3)
        plt.tight_layout()

        # 2. Grafiği Hafızaya Kaydet
        buf = io.BytesIO()
        plt.savefig(buf, format='png')
        buf.seek(0)
        plt.close()
        
        # 3. Gemini Modeli Hazırla
        model = genai.GenerativeModel(config.AI_MODEL_NAME)

        # 4. Prompt Hazırla
        prompt = """
        Bu bir sismogram grafiği. Bu grafiği analiz et.
        Bunun gerçek bir tektonik deprem mi (P ve S dalgaları belirgin mi?) yoksa yapay bir gürültü mü (kamyon, makine, rüzgar) olduğunu belirle.
        
        Cevabını SADECE şu JSON formatında ver:
        {
            "is_earthquake": boolean,
            "confidence": int (0-100),
            "summary": "Kısa Türkçe açıklama (maks 1 cümle)"
        }
        """

        # 5. İsteği Gönder
        from PIL import Image
        image = Image.open(buf)

        response = model.generate_content([prompt, image])
        
        # 6. Cevabı İşle
        text_response = response.text.replace('```json', '').replace('```', '').strip()
        result = json.loads(text_response)
        
        return result

    except Exception as e:
        print(f"SeismicAI Hatası: {e}")
        return {"is_earthquake": False, "confidence": 0, "summary": f"AI Hatası: {str(e)}"}
