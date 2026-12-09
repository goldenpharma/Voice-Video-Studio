# Map data (maps look)

Made by `worker/scripts/prep_maps.py` from Natural Earth (public domain, naturalearthdata.com; no credit needed):

- `countries.json` — 1:50m countries, simplified (name, long name, ISO code, label point, rings).
- `admin1.json` — 1:50m states / provinces of the large countries Natural Earth details at that scale.
- `places.json` — 1:10m populated places (~7,300): name, country, lat, lon, population, other spellings.

The web copies for the scene form's search are `web/src/lib/shared/maps-places.json` and `maps-regions.json`.
No online map tiles and no third-party map styles are used. Run the script again to refresh:

    .venv/bin/python scripts/prep_maps.py            # downloads the GeoJSON once
    .venv/bin/python scripts/prep_maps.py --src DIR  # or reads already downloaded files
