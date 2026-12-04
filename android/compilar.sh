#!/usr/bin/env bash
# Gera o APK do app Android sem Gradle: aapt2 -> javac -> d8 -> zipalign -> apksigner.
# Precisa de: JDK 17+, Android SDK com build-tools 35.0.0 e platforms;android-35.
#   ANDROID_HOME=/caminho/do/sdk ./compilar.sh
# A chave de assinatura fica em android/chave.jks (crie uma com keytool na primeira vez).
# Guarde essa chave: sem ela, versões novas do app não instalam por cima da antiga.
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_HOME:?Defina ANDROID_HOME com a pasta do Android SDK}"
BT="$ANDROID_HOME/build-tools/35.0.0"
JAR="$ANDROID_HOME/platforms/android-35/android.jar"
OUT=build
SAIDA=${SAIDA:-../dist/HortifrutiGestao.apk}
CHAVE=${CHAVE:-chave.jks}
SENHA=${SENHA_CHAVE:-hortifruti}

rm -rf "$OUT" && mkdir -p "$OUT"/{res,gen,classes,dex}
"$BT/aapt2" compile --dir res -o "$OUT/res/res.zip"
"$BT/aapt2" link -o "$OUT/base.apk" -I "$JAR" --manifest AndroidManifest.xml \
  -A assets --java "$OUT/gen" --min-sdk-version 24 --target-sdk-version 35 \
  "$OUT/res/res.zip"
javac -source 11 -target 11 -encoding UTF-8 -nowarn -Xlint:-options -classpath "$JAR" -d "$OUT/classes" \
  $(find src "$OUT/gen" -name '*.java')
"$BT/d8" --release --min-api 24 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
cp "$OUT/base.apk" "$OUT/sem-assinatura.apk"
(cd "$OUT/dex" && zip -qj ../sem-assinatura.apk classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/sem-assinatura.apk" "$OUT/alinhado.apk"
if [ ! -f "$CHAVE" ]; then
  keytool -genkeypair -keystore "$CHAVE" -alias hortifruti -keyalg RSA -keysize 3072 -validity 10000 \
    -storepass "$SENHA" -keypass "$SENHA" -dname "CN=Hortifruti Gestao, O=Hortifruti, C=BR"
fi
mkdir -p "$(dirname "$SAIDA")"
"$BT/apksigner" sign --ks "$CHAVE" --ks-key-alias hortifruti --ks-pass "pass:$SENHA" --key-pass "pass:$SENHA" \
  --v4-signing-enabled false --out "$SAIDA" "$OUT/alinhado.apk"
"$BT/apksigner" verify "$SAIDA"
echo "APK pronto: $SAIDA"
