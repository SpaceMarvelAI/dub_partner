#!/usr/bin/env bash
# Installs the stats timer on the app server. Run once per new instance:
#   ssh ec2-user@<server> bash -s < deploy/aws/setup-stats-timer.sh
set -e
sudo tee /usr/local/bin/dub-stats.sh >/dev/null <<'JOB'
#!/bin/sh
# Refreshes partner and link totals (Vercel Cron does this upstream).
S=$(grep '^CRON_SECRET=' /home/ec2-user/.env | cut -d= -f2- | tr -d '"')
for r in update-partner-stats update-click-stats update-workspace-links-usage; do
  printf 'Authorization: Bearer %s' "$S" | curl -s -m 100 -o /dev/null -H @- -H 'Host: partners.spacemarvel.ai' -w "$r %{http_code}\n" "http://127.0.0.1:3000/api/cron/streams/$r"
done
JOB
sudo chmod 755 /usr/local/bin/dub-stats.sh
printf '[Unit]\nDescription=Refresh partner stats\n[Service]\nType=oneshot\nExecStart=/usr/local/bin/dub-stats.sh\n' | sudo tee /etc/systemd/system/dub-stats.service >/dev/null
printf '[Unit]\nDescription=Refresh partner stats every 2 minutes\n[Timer]\nOnBootSec=2min\nOnUnitActiveSec=2min\n[Install]\nWantedBy=timers.target\n' | sudo tee /etc/systemd/system/dub-stats.timer >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now dub-stats.timer >/dev/null 2>&1
sudo systemctl start dub-stats.service
sudo journalctl -u dub-stats.service -n 6 --no-pager -o cat
systemctl is-active dub-stats.timer
