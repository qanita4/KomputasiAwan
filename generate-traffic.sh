#!/bin/bash
# Simple traffic generator

echo "Generating traffic..."
for i in {1..50}; do
    curl -s http://localhost/health -o /dev/null &
    curl -s http://localhost/api/tickets -o /dev/null &
done
wait
echo "Traffic generated! Check Grafana at http://localhost:3001"
