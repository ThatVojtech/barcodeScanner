#!/bin/bash
# Builds the WMS Android app (wms.apk) and puts it into the web app's static folder.
# Usage: bash ~/android-build/wms-app/build.sh
set -e
cd "$(dirname "$0")"
B=$HOME/android-build
export JAVA_HOME=$B/jdk/Contents/Home
export PATH=$JAVA_HOME/bin:$PATH
BT=$B/sdk/build-tools/34.0.0
AJ=$B/sdk/platforms/android-34/android.jar
WEB=$HOME/Documents/source/barcodeScanner

rm -rf out && mkdir -p out/classes out/dex

"$BT/aapt2" compile --dir res -o out/res.zip
"$BT/aapt2" link -I "$AJ" --manifest AndroidManifest.xml -o out/unsigned.apk out/res.zip
javac -nowarn --release 8 -classpath "$AJ" -d out/classes $(find src -name '*.java')
"$BT/d8" --release --min-api 21 --lib "$AJ" --output out/dex $(find out/classes -name '*.class')
cp out/unsigned.apk out/app.apk
(cd out/dex && zip -q -u ../app.apk classes.dex)
"$BT/zipalign" -f -p 4 out/app.apk out/aligned.apk
"$BT/apksigner" sign --ks "$B/wms-release.jks" --ks-pass file:"$B/wms-release.pass" --out out/wms.apk out/aligned.apk
"$BT/apksigner" verify out/wms.apk

cp out/wms.apk "$HOME/wms-install/public/wms.apk"
echo "Built: $HOME/wms-install/public/wms.apk (served at http://192.168.1.115:8080)"
