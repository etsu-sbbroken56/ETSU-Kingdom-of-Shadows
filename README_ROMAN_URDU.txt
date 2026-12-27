ETSU: KINGDOM OF SHADOWS — ANDROID SOURCE + PLAYABLE WEB BUILD

GAME FILES
- game/index.html: game ka browser entry point
- game/game.js: Three.js gameplay code
- game/models/: 3D character, monster aur equipment models

BROWSER PAR CHALANE KA TAREEQA
1. game folder ko kisi local HTTP server ya static web hosting par serve karein.
2. index.html open karein. GLB models ko file:// se directly open karne par browser security rok sakti hai.
3. Android Chrome par hosted URL open karke Add to Home Screen bhi kiya ja sakta hai.

ANDROID APP SOURCE
- android/ folder Android Studio project hai.
- Android Studio mein android folder open karein.
- Android SDK Platform 35 aur compatible Gradle 8.7 / Android Gradle Plugin 8.6.1 install hone chahiye.
- Build > Build Bundle(s) / APK(s) > Build APK(s).
- Package: com.etsutown.game | Version: 3.0 | Min Android: 6.0 (API 23)

IMPORTANT STATUS
Is delivery mein Android WebView wrapper, game assets aur GitHub Actions build workflow bundled hain. APK GitHub Actions par build hogi; is chat se tumhare GitHub account/repository mein login ya upload nahi kiya ja sakta. APK compile aur Galaxy A06 par runtime test tab tak verified nahi jab tak GitHub Actions successful build aur device test na ho.
Galaxy A06 par FPS, heat, memory aur touch-control verification abhi pending hai.

CONTROLS
- Left joystick: move
- Screen drag: camera
- MAARO: sword / selected tool action
- DASH: dodge
- BAAT: NPC interaction
- Tool buttons: sword, axe, pickaxe
- 🔨: upgrades | ⏸️: pause

SAVE
Game progress browser/WebView local storage mein save hoti hai. App uninstall ya WebView data clear karne se save erase ho sakti hai.

MOBILE SE APK BANANE KA TAREEQA (PC KI ZAROORAT NAHI)
1. GitHub account banayein: https://github.com/signup
2. GitHub app ya Chrome mein github.com khol kar New repository banayein.
   Repository name: ETSU-Kingdom-of-Shadows
   Public ya Private dono chal sakte hain.
3. Repository ke andar Add file > Upload files select karein.
4. Is ZIP ko pehle phone mein extract karein. Extract hone ke baad ZIP ke ANDAR ka sara content upload karein, sirf ZIP file upload na karein. Root par .github, android, game folders aur README file honi chahiye.
5. Commit changes karein aur branch ka naam main rakhein.
6. Repository mein Actions tab kholein. 'Build ETSU Android APK' workflow select karein.
7. Agar workflow pehli dafa disabled ho to 'I understand my workflows, go ahead and enable them' dabayein; phir Run workflow > Run workflow.
8. Build complete hone par green check kholein, neeche Artifacts mein 'ETSU-Kingdom-of-Shadows-debug-apk' download karein. Agar red X aaye to 'ETSU-Android-build-diagnostics' artifact aur build log se error identify hoga.
9. Downloaded ZIP extract karein. app-debug.apk par tap karke install karein. Android agar kahe to browser/file manager ke liye 'Install unknown apps' permission allow karein.

NOTE: GitHub par ZIP ko as a single file upload karne se workflow run nahi hoga. Extracted project ke andar ke files/folders repository ke root par upload karne hain. Workflow fail ho to Actions page ka error screenshot bhejein; us error ke mutabiq fix hoga.
