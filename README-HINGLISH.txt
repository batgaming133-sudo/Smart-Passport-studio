SMART PASSPORT STUDIO - COMPLETE WINDOWS SETUP

FEATURES
- Upload JPG, PNG or WEBP photo.
- Python MediaPipe face detection and automatic passport crop.
- Extra space above face detector box to reduce hair clipping.
- Optional iLoveAPI background removal, followed by selected solid background colour.
- Free basic brightness, contrast, colour and sharpness adjustment.
- 6-photo 35 x 45 mm or 8-photo 25 x 35 mm layout.
- 6 x 4 inch print sheet, JPG and PDF download.

FIRST-TIME SETUP
1. Install Node.js LTS from https://nodejs.org/
2. Install Python 3.11 or 3.12. During setup, tick "Add Python to PATH".
3. Extract this ZIP to a normal folder, for example D:\SmartPassportStudio.
4. Double-click setup.bat and wait until it says SETUP COMPLETE.
5. Open .env in Notepad and add your iLoveAPI PUBLIC KEY after ILOVEAPI_PUBLIC_KEY=.
   Background removal will not work until a valid public key is added.
6. Double-click start.bat.
7. Open http://localhost:3000 in Chrome or Edge.

IMPORTANT
- Do not share .env. It contains your private API credentials. The ZIP intentionally does not include your real .env.
- Keep python/face_detector.tflite in the python folder.
- If background removal is not configured or the API fails, the app now shows an error instead of pretending the selected colour was applied.
- Select "Keep original background" if you do not want to use iLoveAPI.
- The app cannot guarantee official acceptance for every country's passport/visa rules. Check the required photo dimensions before printing.
- The app's crop depends on the photo. Check the preview for hair, ears, shoulders and framing before printing.

TROUBLESHOOTING
- If Python setup fails, install Python 3.11/3.12 and run setup.bat again.
- If npm is not recognized, reinstall Node.js LTS and reopen Windows.
- If port 3000 is already in use, close the other app using it or change PORT in .env.


Order History Supabase setup aur per-order one-month auto-delete ke liye ORDER-HISTORY-SUPABASE-SETUP-HINGLISH.txt padhein. Updated supabase_setup.sql ko Supabase SQL Editor mein run karna zaroori hai.


FEEDBACK SCREENSHOT / FILE UPLOAD UPDATE
- Feedback form supports up to 5 JPG, PNG or PDF attachments (10 MB each).
- Attachments are uploaded to the private Supabase Storage bucket sps-feedback-attachments. The server creates this bucket automatically when the first attachment is uploaded.
- The support email contains signed attachment links valid for 7 days.
- Ensure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are configured in the private server environment. Never put the service-role key in public browser files.
- All non-home public pages now show a Back to Home control. Glass styling applies to public pages; Shopkeeper Dashboard and Order History remain non-glass.

LATEST A-TO-Z UPDATE (31 DECEMBER 2026)
- Home page mobile header is reorganized into a compact brand/menu row, a navigation row, and an account-controls row. Desktop home navigation remains unchanged.
- Mobile home page hides only the lower Open Studio button; the Smart Passport Studio and Scan to Print cards remain.
- Shopkeeper registration now accepts Full Name, Email ID, Password, Shop Name, and Payment QR image.
- Customer Scan to Print displays the registered Shop Name after a Shop QR is scanned.
- Scan to Print includes a Half Cut (2 copies per A4 page) option in the order settings.
- Run the updated supabase_setup.sql once to add user_profiles.shop_name before using the new Shopkeeper registration.
- Keep SUPABASE_SERVICE_ROLE_KEY private in the server .env / Render Environment. Never commit .env to GitHub.
- This update stores the uploaded shop Payment QR only; it does not add customer payment collection or automatic payment verification.
See A2Z-MOBILE-REGISTRATION-UPDATE-HINGLISH.txt for the exact change summary and deployment steps.
