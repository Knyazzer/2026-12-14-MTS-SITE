#!/bin/zsh
set -eu
cd -- "${0:A:h}"
base="http://127.0.0.1:48207"
print -r -- "Редакция   $base/admin"
print -r -- "Участник   $base/"
if /usr/bin/curl -fsS --noproxy '*' --max-time 1 "$base/admin/api/session" 2>/dev/null | /usr/bin/grep -q '"setup":'; then
  print -r -- "Кабинет уже запущен."
  /usr/bin/open "$base/admin"
  exit 0
fi
for runtime in "$HOME"/.nvm/versions/node/v24*/bin/node(N) /opt/homebrew/bin/node /usr/local/bin/node "${commands[node]:-}"; do
  if [[ -x "$runtime" ]] && "$runtime" -e 'if(parseInt(process.versions.node)<24) process.exit(1); require("node:sqlite")' 2>/dev/null; then
    print -r -- "Оставьте это окно открытым на время работы. Для остановки нажмите Control+C."
    unset RADIO_LOCAL_DIR
    export PORT=48207
    (
      for attempt in {1..30}; do
        if /usr/bin/curl -fsS --noproxy '*' --max-time 1 "$base/admin/api/session" 2>/dev/null | /usr/bin/grep -q '"setup":'; then
          /usr/bin/open "$base/admin"
          break
        fi
        sleep .25
      done
    ) &
    exec "$runtime" design-prototype/editor/server.mjs
  fi
done
print -r -- "Для запуска кабинета установите Node.js 24 с модулем SQLite."
exit 1
