#!/bin/bash
# Automated backup script

TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_DIR="/var/lib/companydb/backups"

# Create backup
cp /var/lib/companydb/important.db $BACKUP_DIR/$TIMESTAMP_important.db

# Compress backup
gzip $BACKUP_DIR/$TIMESTAMP_important.db

# Remove backups older than 30 days
find $BACKUP_DIR -name "*.db.gz" -type f -mtime +30 -delete

echo "Backup completed: $BACKUP_DIR/$TIMESTAMP_important.db.gz" >> /var/log/backup.log
