#!/bin/bash
source ../.env
newman run collection.json -e environment.json \
--env-var JWT_SECRET=$JWT_SECRET \
--insecure