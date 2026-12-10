Dark cinematic maps (The Vanishing Road style): a dark map where regions light up red, routes drawn in red between real places, real photos full screen with a slow move, date cards, quote cards with their source, title cards. Scenes run 3 to 12 seconds.

- "map_region": "regions" are real country names (for example "Kazakhstan") or "State, Country" for a state or province of a large country (for example "Texas, United States of America"); one short "label" (a place name or a phrase from the script); "view_from" and "view_to" are one of world, europe, middle_east, central_asia, south_asia, east_asia, africa, americas, fit ("fit" frames the regions). Start wide and end on "fit" when the line introduces a place.
- "map_route": "stops" in travel order, each {"place": "City, Country"} using a real city name, or {"lat", "lon"} for a point that is not a city, with an optional short "label"; 2 to 8 stops; views as above (usually "fit").
- "photo_full": "photo_query" describes the real place or object (never a named real person); "move" is push_in, pull_out, pan_left or pan_right; a short "caption" sits on a dark gradient at the bottom. "photo_pair": two real photos side by side ("a_query", "b_query").
- "date_card": the big year or date in "date" and a short line in "label".
- "quote_card": the quote word for word in "quote" and its "source" (who said or wrote it, and where) — a quote card always has a source.
- "title_card": "big" and an optional "sub", for chapter openings.
- Labels are short (a few words) so they fit on the map; never more than 30 characters.
