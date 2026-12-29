#!/bin/sh
# Démarre, arrête ou relance le serveur CruxPlan sur un NAS Synology, sans Docker.
# Usage : sh cruxplan.sh start | stop | restart | status
cd "$(dirname "$0")" || exit 1
DIR=$(pwd)
PID="$DIR/data/cruxplan.pid"
LOG="$DIR/data/cruxplan.log"
CONF="$DIR/cruxplan.conf"
mkdir -p data

# Après un redémarrage du NAS, le numéro enregistré peut désigner un tout autre programme : on vérifie que c'est bien CruxPlan.
running() { [ -s "$PID" ] && [ -r "/proc/$(cat "$PID")/cmdline" ] && tr '\0' ' ' < "/proc/$(cat "$PID")/cmdline" | grep -qF "$DIR/cruxplan.sh supervise"; }

say() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$LOG"; }
memory() { awk '/^MemAvailable/ { print int($2 / 1024) }' /proc/meminfo; }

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

# Relance le serveur s'il s'arrête de façon imprévue, puis abandonne s'il n'arrive pas à démarrer :
# un NAS à 512 Mo ne doit pas passer son temps à recommencer.
supervise() {
  trap 'kill "$CHILD" 2>/dev/null; wait "$CHILD" 2>/dev/null; exit 0' TERM INT
  FAILS=0
  while :; do
    say "Démarrage, $(memory) Mo de mémoire disponible sur le NAS."
    BEGIN=$(date +%s)
    (
      # Les services du NAS passent avant CruxPlan, pour le processeur comme si la mémoire vient à manquer.
      echo 800 > /proc/self/oom_score_adj
      command -v nice >/dev/null && set -- nice -n 10 "$1"
      exec "$@" --disable-warning=ExperimentalWarning --max-semi-space-size=1 --max-old-space-size=160 "--env-file=$CONF" main.mjs
    ) >> "$LOG" 2>&1 &
    CHILD=$!
    wait "$CHILD"
    if [ $(($(date +%s) - BEGIN)) -ge 60 ]; then FAILS=1; else FAILS=$((FAILS + 1)); fi
    if [ "$FAILS" -ge 5 ]; then
      say "Cinq démarrages ratés de suite : CruxPlan reste arrêté. Corrige le problème indiqué plus haut, puis relance la tâche."
      exit 1
    fi
    sleep $((FAILS * 10)) &
    CHILD=$!
    wait "$CHILD"
  done
}

stop() {
  running || { echo "CruxPlan est arrêté."; rm -f "$PID"; return; }
  P=$(cat "$PID")
  kill "$P" || { echo "CruxPlan a été lancé par un autre utilisateur : arrête-le depuis la même tâche."; exit 1; }
  i=0
  while running && [ $i -lt 15 ]; do sleep 1; i=$((i + 1)); done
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
