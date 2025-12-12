import os

# Telegram Ayarları
# Bu dosyayı GitHub'a yükleyebilirsiniz. Şifreler Vercel'den çekilecek.
# Vercel -> Project Settings -> Environment Variables kısmına ekleyin

TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "")
TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "")

# Bildirim Ayarları
# "True" veya "False" string olarak gelir, bool'a çeviriyoruz
ENABLE_TELEGRAM = os.getenv("ENABLE_TELEGRAM", "True").lower() == "true"

# Google Gemini AI Ayarları
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
AI_MODEL_NAME = os.getenv("AI_MODEL_NAME", "gemini-2.5-flash-lite")
