CREATE TABLE desk_history (
  rev INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  doi TEXT NOT NULL,
  body TEXT NOT NULL,
  saved INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX desk_history_paper ON desk_history(owner,doi,rev);
--> statement-breakpoint
CREATE INDEX desk_history_changes ON desk_history(owner,rev);
--> statement-breakpoint
CREATE TABLE desk_position (
  owner TEXT PRIMARY KEY NOT NULL,
  stamp INTEGER NOT NULL,
  body TEXT NOT NULL
);
