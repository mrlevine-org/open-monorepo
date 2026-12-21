-- A player's plays of a game's levels (ADR 0007). Deleted with the player.
CREATE TABLE plays (
  id integer PRIMARY KEY AUTOINCREMENT,
  user_id text NOT NULL REFERENCES users(id) ON DELETE cascade,
  game text NOT NULL,
  level text NOT NULL,
  score integer NOT NULL,
  answers integer NOT NULL,
  created_at integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
CREATE INDEX plays_player_level_idx ON plays (user_id, game, level, created_at);
