#!/bin/sh
# Use the container's own listener. Neither redirects nor a second attempt count.
url=http://127.0.0.1:8000/health
if command -v curl >/dev/null 2>&1; then
    code=$(curl -q --noproxy '*' --silent --max-time 4 --output /dev/null \
        --write-out '%{http_code}' "$url") || exit 1
    [ "$code" = 200 ]
elif command -v wget >/dev/null 2>&1 && command -v timeout >/dev/null 2>&1; then
    headers=$(timeout 4 wget --no-config --no-proxy --tries=1 --timeout=4 \
        --max-redirect=0 --server-response --output-document=/dev/null "$url" 2>&1) || exit 1
    while read -r protocol code rest; do
        case "$protocol" in
            HTTP/*) [ "$code" = 200 ]; exit $? ;;
        esac
    done <<EOF
$headers
EOF
    exit 1
else
    exit 1
fi
