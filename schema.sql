-- Dispensa sovaracing · schema Supabase (v0.3)
-- Accesso: solo l'utente sovaracing@gmail.com, dopo il login.
create table if not exists articoli (
  id text primary key, nome text not null, cat text, zona text, unita text default 'g',
  formato numeric, porzione numeric, "gPezzo" numeric, kcal numeric, c numeric, p numeric, f numeric,
  fornitore text, sempre boolean default false, "scortaMin" numeric, lotto numeric, "consumoSett" numeric,
  "rxScontrino" text, "rxMfp" text, attivo boolean default true, note text);
create table if not exists prezzi (
  id text primary key, data date, art text, fornitore text, descr text, qta numeric,
  "prezzoConf" numeric, "prezzoKg" numeric, "prezzoPz" numeric, doc text);
create table if not exists movimenti (
  id text primary key, ts text, data date, art text, dove text, tipo text, qta numeric,
  prezzo numeric, fornitore text, rif text, nota text);
create table if not exists pasti (
  id text primary key, ts text, data date, pasto text, art text, nome text, qta numeric, unita text, dove text,
  kcal numeric, c numeric, p numeric, f numeric, costo numeric, risparmio numeric, fornitore text, nota text);
create table if not exists diario (
  data date primary key, kcal numeric, c numeric, p numeric, f numeric, fonte text);
create table if not exists config (
  chiave text primary key, valore jsonb);
-- nuove
create table if not exists attivita (
  id text primary key, ts text, data date, tipo text, minuti numeric, watt numeric, kcal numeric, nota text);
create table if not exists obiettivi (            -- valido dalla data "dal" fino al successivo
  dal date primary key, kcal numeric, "cMin" numeric, "cMax" numeric, "pMin" numeric, "pMax" numeric, "fMin" numeric, "fMax" numeric);

create index if not exists movimenti_art on movimenti(art);
create index if not exists pasti_data on pasti(data);
create index if not exists prezzi_art on prezzi(art);

do $$ declare t text; begin
  foreach t in array array['articoli','prezzi','movimenti','pasti','diario','config','attivita','obiettivi'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists solo_io on %I', t);
    execute format($p$create policy solo_io on %I for all to authenticated
      using ((auth.jwt()->>'email') = 'sovaracing@gmail.com')
      with check ((auth.jwt()->>'email') = 'sovaracing@gmail.com')$p$, t);
  end loop;
end $$;

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on all tables in schema public from anon;
