-- Fin du déficit avancée au 28 mars 2027 (Athlète, 26 décembre 2026). Une seule fois, et seulement si l'ancienne date
-- par défaut (25 avril) est enregistrée : une date choisie à la main ne bouge pas.
UPDATE `settings` SET `value` = json_set(`value`, '$.lossUntil', '2027-03-28')
WHERE `key` = 'season_plan' AND json_extract(`value`, '$.lossUntil') = '2027-04-25' AND json_extract(`value`, '$.launch') <= '2027-02-28';
