-- Allergie du conjoint : aucun plat contenant des œufs, quelle que soit la cuisson.
-- L'ancien statut « cuit à cœur au four » devient « Sans conjoint / contient des œufs ».
UPDATE `recipes` SET `egg_status` = 'athlete_seule' WHERE `egg_status` = 'cuit_a_coeur_four';
