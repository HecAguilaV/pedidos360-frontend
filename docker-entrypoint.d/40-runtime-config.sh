#!/bin/sh
set -e

mkdir -p /usr/share/nginx/html/assets

cat <<EOF > /usr/share/nginx/html/assets/runtime-config.json
{
  "cognito": {
    "domain": "${COGNITO_DOMAIN:-}",
    "clientId": "${COGNITO_CLIENT_ID:-}",
    "userPoolId": "${COGNITO_USER_POOL_ID:-}",
    "region": "${COGNITO_REGION:-us-east-1}",
    "redirectUri": "${COGNITO_REDIRECT_URI:-}",
    "scopes": "${COGNITO_SCOPES:-openid profile email}"
  }
}
EOF

# Inject RabbitMQ Management Basic Auth header for /api/ops/rabbitmq/
RABBIT_CRED="${RABBITMQ_USER:-guest}:${RABBITMQ_PASS:-guest}"
RABBIT_BASIC_B64=$(printf '%s' "${RABBIT_CRED}" | base64 | tr -d '\n')
sed -i "s|__RABBITMQ_BASIC_AUTH__|${RABBIT_BASIC_B64}|g" /etc/nginx/conf.d/default.conf
