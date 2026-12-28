#!/bin/sh
# Démarre, arrête ou relance le serveur CruxPlan sur un NAS Synology, sans Docker.
# Usage : sh cruxplan.sh start | stop | restart | status
cd "$(dirname "$0")" || exit 1
DIR=$(pwd)
PID="$DIR/data/cruxplan.pid"
LOG="$DIR/data/cruxplan.log"
CONF="$DIR/cruxplan.conf"
mkdir -p data

running() { [ -f "$PID" ] && kill -0 "$(cat "$PID")" 2>/dev/null; }

find_node() {
  for n in /var/packages/Node.js_v24/target/usr/local/bin/node /var/packages/Node.js_v22/target/usr/local/bin/node "$(command -v node)"; do
    [ -x "$n" ] && "$n" -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' 2>/dev/null && { echo "$n"; return; }
  done
  return 1
}

start() {
  running && { echo "CruxPlan tourne déjà."; return; }
  [ -f "$CONF" ] || { echo "Fichier cruxplan.conf absent : copie cruxplan.conf.exemple et remplis-le."; exit 1; }
  NODE=$(find_node) || { echo "Node.js 22 introuvable : installe « Node.js v22 » depuis le Centre de paquets."; exit 1; }
  # Garde le journal précédent et évite qu'il ne grossisse sans fin.
  [ -f "$LOG" ] && mv -f "$LOG" "$LOG.1"
  nohup sh "$DIR/cruxplan.sh" supervise "$NODE" >/dev/null 2>&1 &
  echo $! > "$PID"
  sleep 4
  if running && grep -q "Server listening" "$LOG"; then echo "CruxPlan est démarré."
  else echo "Le démarrage a échoué ou prend du temps. Dernières lignes du journal :"; tail -n 5 "$LOG"; fi
}

# Relance le serveur s'il s'arrête de façon imprévue.
supervise() {
  trap 'kill "$CHILD" 2>/dev/null; wait "$CHILD" 2>/dev/null; exit 0' TERM INT
  while :; do
    "$1" --disable-warning=ExperimentalWarning --max-old-space-size=160 "--env-file=$CONF" main.mjs >> "$LOG" 2>&1 &
    CHILD=$!
    wait "$CHILD"
    sleep 10 &
    CHILD=$!
    wait "$CHILD"
  done
}

stop() {
  running || { echo "CruxPlan est arrêté."; rm -f "$PID"; return; }
  P=$(cat "$PID")
  kill "$P"
  i=0
  while kill -0 "$P" 2>/dev/null && [ $i -lt 15 ]; do sleep 1; i=$((i + 1)); done
  rm -f "$PID"
  echo "CruxPlan est arrêté."
}

case "$1" in
  start) start ;;
  stop) stop ;;
  restart) stop; start ;;
  status) if running; then echo "CruxPlan tourne."; else echo "CruxPlan est arrêté."; exit 1; fi ;;
  supervise) supervise "$2" ;;
  *) echo "Usage : sh cruxplan.sh start | stop | restart | status"; exit 1 ;;
esac
