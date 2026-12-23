# Smart Passport Studio — Local API Edition

## Requirements
- Windows 10/11
- Node.js 20 or newer
- Internet connection (the local server calls the image-processing API)

## Setup
1. Install Node.js from https://nodejs.org/ if it is not already installed.
2. Extract this ZIP to a folder, for example `C:\SmartPassportStudio`.
3. Open that folder in File Explorer.
4. Copy `.env.example` and rename the copy to `.env`.
5. Open `.env` in Notepad and replace `PASTE_YOUR_SECRET_KEY_HERE` with your project Secret Key.
   - Do not paste the Secret Key into `public/index.html`.
   - Do not share the `.env` file or upload it to the internet.
6. In the folder address bar type `cmd` and press Enter.
7. Run:
   ```
   npm install
   npm start
   ```
8. Open http://localhost:3000 in Chrome.

## How it works
The browser sends the photo to the local Node server. The server keeps the Secret Key private and performs the task sequence:
start task -> upload image -> process removebackgroundimage -> download result.
The API integration uses the documented task workflow and `X-Api-Key` server-side authentication.

## Notes
- The selected photo is sent to the external image-processing API for background removal.
- The API may consume credits for each successful processed image. The current published pricing lists background removal at 10 credits per file; check your account plan before bulk use.
- Local means the website interface and backend run on this computer. Internet is still required for the external API.
- Do not use the app as a substitute for checking the photo rules of the relevant passport/visa authority.
