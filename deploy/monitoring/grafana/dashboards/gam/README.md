Gam's Grafana dashboards. Put `*.json` files on the server in
`/opt/roomkit/monitoring/grafana/dashboards/gam/`; they are provisioned into
the "Gam" folder. The deploy's rsync excludes this directory's contents, so
files placed here on the server survive RoomKit deploys. Give each dashboard a
fixed `uid` starting with `gam-`.
