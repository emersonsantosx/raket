#!/usr/bin/env bash
# Assina o APK com a chave fixa do Raket, para um APK novo atualizar o instalado sem desinstalar.
# Usado pelo build.yml. A chave vem dos segredos do repositorio em CHAVE_B64 (arquivo PKCS12 em base64) e CHAVE_SENHA.
# Sem os segredos, falha: APK com chave temporaria nao instala por cima do assinado com a chave fixa.
set -euo pipefail
APK=$1
RAIZ=$(cd "$(dirname "$0")/.." && pwd)
FERRAMENTAS="$ANDROID_HOME/build-tools/36.0.0"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
erro() { echo "::error::$1"; exit 1; }

if [ -n "${CHAVE_B64:-}" ] && [ -n "${CHAVE_SENHA:-}" ]; then
  TIPO=fixa
  printf %s "$CHAVE_B64" | tr -d '[:space:]' | base64 -d > "$TMP/chave.p12" || erro "ANDROID_KEYSTORE_BASE64 nao e um base64 valido: copie o valor inteiro de novo"
elif [ -n "${CHAVE_B64:-}${CHAVE_SENHA:-}" ]; then
  erro "So um dos segredos esta cadastrado: precisa de ANDROID_KEYSTORE_BASE64 e ANDROID_KEYSTORE_PASSWORD"
else
  erro "Segredos da chave nao cadastrados: precisa de ANDROID_KEYSTORE_BASE64 e ANDROID_KEYSTORE_PASSWORD"
fi

"$FERRAMENTAS/zipalign" -f 4 "$APK" "$TMP/alinhado.apk" || erro "Nao foi possivel alinhar o APK"
cp "$TMP/alinhado.apk" "$APK"
"$FERRAMENTAS/apksigner" sign --ks "$TMP/chave.p12" --ks-key-alias raket --ks-pass env:CHAVE_SENHA --key-pass env:CHAVE_SENHA "$APK" \
  || erro "Nao foi possivel assinar: confira os dois segredos"
"$FERRAMENTAS/apksigner" verify --print-certs "$APK" > "$TMP/certificado.txt"
DIGITAL=$(grep -m1 "certificate SHA-256 digest" "$TMP/certificado.txt" | awk '{print $NF}')
echo "Chave $TIPO, certificado SHA-256: $DIGITAL"
ESPERADA=$(tr -d ':[:space:]' < "$RAIZ/android/assinatura.sha256" | tr 'A-F' 'a-f')
[ "$DIGITAL" = "$ESPERADA" ] || erro "A chave dos segredos nao e a do jogo (android/assinatura.sha256)"
