-- Correspondance des indicateurs CHT avec les éléments de données DHIS2, par workflow OpenFn.
-- Remplace les onglets « DataElements Mapping » des fichiers Google Sheets.
-- Une ligne = une cible DHIS2 (dataset, élément, combinaison de catégories, combinaison d'attributs)
-- alimentée par un indicateur CHT (`indicator_name`, colonne de la vue PostgreSQL du workflow).
-- `indicator_name` peut rester vide : élément DHIS2 du formulaire pas encore alimenté par CHT.
CREATE TABLE indicator_mappings (
 id bigserial PRIMARY KEY,
 workflow text NOT NULL CHECK (workflow IN ('asc','superviseur','sebac')),
 indicator_name text CHECK (indicator_name IS NULL OR indicator_name ~ '^[a-z0-9_]{1,120}$'),
 dataset_uid text NOT NULL CHECK (dataset_uid ~ '^[A-Za-z][A-Za-z0-9]{10}$'),
 dataelement_uid text NOT NULL CHECK (dataelement_uid ~ '^[A-Za-z][A-Za-z0-9]{10}$'),
 coc_uid text NOT NULL CHECK (coc_uid ~ '^[A-Za-z][A-Za-z0-9]{10}$'),
 aoc_uid text NOT NULL CHECK (aoc_uid ~ '^[A-Za-z][A-Za-z0-9]{10}$'),
 indicator_type text CHECK (indicator_type IS NULL OR length(indicator_type) <= 60),
 active boolean NOT NULL DEFAULT true,
 valid_from date,
 valid_to date,
 labels jsonb NOT NULL DEFAULT '{}'::jsonb,
 note text CHECK (note IS NULL OR length(note) <= 500),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by text NOT NULL,
 CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_to >= valid_from)
);
-- Une même cible DHIS2 ne peut apparaître qu'une fois par workflow et date de début de validité.
CREATE UNIQUE INDEX indicator_mappings_target ON indicator_mappings
 (workflow, dataelement_uid, coc_uid, aoc_uid, coalesce(valid_from, '-infinity'::date));
CREATE INDEX indicator_mappings_workflow ON indicator_mappings (workflow, indicator_name);
