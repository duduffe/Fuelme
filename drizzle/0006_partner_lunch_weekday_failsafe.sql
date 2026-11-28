-- Arbitrage Lot 1 (fail-safe allergie) : déjeuner en télétravail en semaine « ensemble » par défaut,
-- y compris pour une base où le formulaire des Réglages avait enregistré l'ancien défaut (false).
UPDATE `settings` SET `value` = 'true' WHERE `key` = 'partner_lunch_weekday';
