-- Latest stamp across collections determines the last active collection.
CREATE TABLE desk_collection_position (
  owner TEXT NOT NULL,
  collection_id TEXT NOT NULL,
  stamp INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY(owner,collection_id)
);
