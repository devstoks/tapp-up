# Parte comum dos dois servidores (porta 80 e 443): arquivos do front, API e tempo real.
# Fica num arquivo só para HTTP e HTTPS nunca divergirem. Incluído por default.conf.
server_tokens off;

root /usr/share/nginx/html;
index index.html;

# Maior corpo aceito numa requisição. Uma foto tem no máximo 5 MB (a API confere de novo); 6m dá folga para o cabeçalho.
# O envio do VÍDEO do prato tem o seu próprio bloco (abaixo), o único com limite maior.
client_max_body_size 6m;

gzip on;
gzip_types text/css application/javascript application/json image/svg+xml;
gzip_min_length 1024;

location = /healthz {
  access_log off;
  default_type text/plain;
  return 200 'ok';
}

# Tempo real da equipe (cozinha, comandas, Salão): SSE, uma conexão que fica ABERTA e recebe avisos (ver docs/adr/001-tempo-real-sse.md).
# Sem este bloco o Nginx seguraria a resposta em um buffer e os avisos chegariam em blocos, com atraso. Três ajustes importam:
#  - proxy_buffering off ........ entrega cada aviso na hora (a API também manda X-Accel-Buffering: no, cinto e suspensório);
#  - Connection '' .............. mantém a conexão com a API viva (o bloco de baixo manda "close" quando não há Upgrade);
#  - proxy_read_timeout longo ... a API envia um "ainda estou aqui" a cada 25 s e refaz a conexão a cada 30 min; 1 h é folga.
# Na Cloudflare, o SSE passa (resposta text/event-stream, sem compressão) e o limite de 100 s sem receber nada é vencido pelo "ainda estou aqui".
location = /api/tenant/admin/stream {
  set $api_upstream http://api:3333;
  proxy_pass $api_upstream;
  proxy_http_version 1.1;
  proxy_set_header Host $http_host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $remote_addr;
  proxy_set_header X-Forwarded-Proto $forwarded_proto;
  proxy_set_header Connection '';
  proxy_buffering off;
  proxy_cache off;
  gzip off;
  proxy_read_timeout 1h;
}

# Envio do vídeo do prato (até 40 MB, a API confere de novo). Só esta rota aceita corpo grande; o resto continua em 6m.
# A API recebe o arquivo e manda para o Cloudflare R2. Sem buffer em disco no Nginx (o arquivo vai direto para a API).
location ~ ^/api/tenant/admin/products/[0-9a-f-]+/video$ {
  client_max_body_size 45m;
  proxy_request_buffering off;
  set $api_upstream http://api:3333;
  proxy_pass $api_upstream;
  proxy_http_version 1.1;
  proxy_set_header Host $http_host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $remote_addr;
  proxy_set_header X-Forwarded-Proto $forwarded_proto;
  proxy_set_header Connection '';
  proxy_read_timeout 120s;
  proxy_send_timeout 120s;
}

# API
location ~ ^/api/ {
  set $api_upstream http://api:3333;
  proxy_pass $api_upstream;
  proxy_http_version 1.1;
  proxy_set_header Host $http_host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $remote_addr;   # sobrescreve (não acrescenta): ninguém consegue forjar o próprio IP
  proxy_set_header X-Forwarded-Proto $forwarded_proto;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection $connection_upgrade;
  proxy_read_timeout 75s;
}

# Arquivos do front com nome único (hash): podem ficar em cache por 1 ano.
location /assets/ {
  try_files $uri =404;
  add_header Cache-Control "public, max-age=31536000, immutable";
  add_header X-Content-Type-Options nosniff;
}

# Qualquer outro caminho é uma página do app (React): devolve o index.html.
location / {
  try_files $uri /index.html;
  add_header Cache-Control "no-cache";
  add_header X-Content-Type-Options nosniff;
  add_header X-Frame-Options DENY;
  add_header Referrer-Policy strict-origin-when-cross-origin;
}
