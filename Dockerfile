# Python 3.10 tabanlı hafif bir imaj kullanalım
FROM python:3.10-slim

# Çalışma dizinini ayarla
WORKDIR /app

# Sistem bağımlılıklarını yükle (Gerekirse)
RUN apt-get update && apt-get install -y \
    gcc \
    libxml2-dev \
    libxslt-dev \
    && rm -rf /var/lib/apt/lists/*

# Gereksinimleri kopyala ve yükle
COPY requirements.txt .
# pip'i güncelle ve paketleri yükle (Cache kullanmadan)
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

# Tüm proje dosyalarını kopyala
COPY . .

# Flask portunu dışarı aç (Render genelde PORT env var'ı atar)
ENV PORT=5000
EXPOSE 5000

# Uygulamayı başlat
CMD ["python", "main.py"]
