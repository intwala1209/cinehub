const TMDB_BASE = "https://api.themoviedb.org/3";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

const SOUTH_HINDI_DUBBED_IDS = [
  281957, 579974, 587412, 690957, 939243, 897087, 786892, 949229, 937278
];

const REGIONAL_LANGUAGES = {
  "south-original": ["ta", "te", "ml", "kn"],
  gujarati: ["gu"],
  punjabi: ["pa"],
  marathi: ["mr"],
  bhojpuri: ["bho"],
  korean: ["ko"]
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" }
  });
}

async function tmdb(path, env, params = {}) {
  if (!env.TMDB_API_READ_ACCESS_TOKEN) throw new Error("TMDB API token is not configured.");
  const url = new URL(TMDB_BASE + path);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  }
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${env.TMDB_API_READ_ACCESS_TOKEN}`, accept: "application/json" }
  });
  if (!response.ok) throw new Error(`TMDB request failed: ${response.status}`);
  return response.json();
}

function pageNumber(value) {
  const n = Number(value || 1);
  return Number.isFinite(n) ? Math.max(1, Math.min(500, Math.floor(n))) : 1;
}

function filterParams(url, type) {
  const params = {};
  const genre = url.searchParams.get("genre");
  const year = url.searchParams.get("year");
  if (genre && /^\d+$/.test(genre)) params.with_genres = genre;
  if (year && /^\d{4}$/.test(year)) {
    params[type === "tv" ? "first_air_date_year" : "primary_release_year"] = year;
  }
  return params;
}

function safeSort(value) {
  const allowed = [
    "popularity.desc", "vote_average.desc",
    "primary_release_date.desc", "primary_release_date.asc",
    "first_air_date.desc", "first_air_date.asc",
    "original_title.asc", "original_name.asc"
  ];
  return allowed.includes(value) ? value : "popularity.desc";
}

async function catalogue(url, env) {
  const type = url.searchParams.get("type") === "tv" ? "tv" : "movie";
  const category = url.searchParams.get("category") === "bollywood" ? "bollywood" : "hollywood";
  return tmdb(`/discover/${type}`, env, {
    page: pageNumber(url.searchParams.get("page")),
    sort_by: safeSort(url.searchParams.get("sort")),
    with_original_language: category === "bollywood" ? "hi" : "en",
    include_adult: "false",
    ...filterParams(url, type)
  });
}

async function regional(url, env) {
  const category = url.searchParams.get("category") || "south-original";
  const languages = REGIONAL_LANGUAGES[category];
  if (!languages && category !== "international") {
    return { page: 1, results: [], total_pages: 0, total_results: 0 };
  }
  return tmdb("/discover/movie", env, {
    page: pageNumber(url.searchParams.get("page")),
    sort_by: safeSort(url.searchParams.get("sort")),
    include_adult: "false",
    with_original_language: languages ? languages.join("|") : undefined,
    without_original_language: category === "international" ? "en|hi|ta|te|ml|kn|gu|pa|mr|bho|ko" : undefined,
    ...filterParams(url, "movie")
  });
}

async function southHindiDubbed(url, env) {
  const page = pageNumber(url.searchParams.get("page"));
  const sort = url.searchParams.get("sort") || "featured";
  const found = await Promise.all(SOUTH_HINDI_DUBBED_IDS.map(async id => {
    try {
      return { ...(await tmdb(`/movie/${id}`, env)), media_type: "movie", hindi_dubbed: true };
    } catch {
      return null;
    }
  }));
  let movies = found.filter(Boolean);
  const genre = url.searchParams.get("genre");
  const year = url.searchParams.get("year");
  if (genre && /^\d+$/.test(genre)) movies = movies.filter(m => (m.genres || []).some(g => g.id === Number(genre)));
  if (year && /^\d{4}$/.test(year)) movies = movies.filter(m => (m.release_date || "").startsWith(year));
  if (sort === "newest") movies.sort((a, b) => (b.release_date || "").localeCompare(a.release_date || ""));
  else if (sort === "oldest") movies.sort((a, b) => (a.release_date || "").localeCompare(b.release_date || ""));
  else if (sort === "rating") movies.sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0));
  else if (sort === "az") movies.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  const perPage = 20;
  return {
    page,
    results: movies.slice((page - 1) * perPage, page * perPage),
    total_pages: Math.max(1, Math.ceil(movies.length / perPage)),
    total_results: movies.length
  };
}

async function searchTitles(url, env) {
  const type = url.searchParams.get("type") === "tv" ? "tv" : "movie";
  const query = (url.searchParams.get("query") || "").trim();
  if (!query) return { page: 1, results: [], total_pages: 0, total_results: 0 };
  const data = await tmdb(`/search/${type}`, env, {
    query, page: pageNumber(url.searchParams.get("page")), include_adult: "false"
  });
  const catalog = url.searchParams.get("catalog") || "";
  const languageMap = {
    "hollywood-movies": ["en"], "hollywood-tv": ["en"],
    "bollywood-movies": ["hi"], "bollywood-tv": ["hi"],
    "south-original": ["ta", "te", "ml", "kn"],
    gujarati: ["gu"], punjabi: ["pa"], marathi: ["mr"],
    bhojpuri: ["bho"], korean: ["ko"]
  };
  const allowed = languageMap[catalog];
  if (allowed) data.results = (data.results || []).filter(item => allowed.includes(item.original_language));
  const genre = url.searchParams.get("genre");
  const year = url.searchParams.get("year");
  if (genre && /^\d+$/.test(genre)) data.results = (data.results || []).filter(item => (item.genre_ids || []).includes(Number(genre)));
  if (year && /^\d{4}$/.test(year)) {
    const dateKey = type === "tv" ? "first_air_date" : "release_date";
    data.results = (data.results || []).filter(item => (item[dateKey] || "").startsWith(year));
  }
  return data;
}

async function handle(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  try {
    if (path === "/health") return json({ status: "ok", service: "CineHub API", tmdbConfigured: !!env.TMDB_API_READ_ACCESS_TOKEN });
    if (path === "/catalog") return json(await catalogue(url, env));
    if (path === "/regional") return json(await regional(url, env));
    if (path === "/south-hindi-dubbed") return json(await southHindiDubbed(url, env));
    if (path === "/search") return json(await searchTitles(url, env));
    if (path === "/genres") {
      const type = url.searchParams.get("type") === "tv" ? "tv" : "movie";
      return json(await tmdb(`/genre/${type}/list`, env, { language: "en" }));
    }
    const movie = path.match(/^\/movie\/(\d+)$/);
    if (movie) return json(await tmdb(`/movie/${movie[1]}`, env, { language: "en-US", append_to_response: "images", include_image_language: "en,null" }));
    const tv = path.match(/^\/tv\/(\d+)$/);
    if (tv) return json(await tmdb(`/tv/${tv[1]}`, env, { language: "en-US", append_to_response: "images", include_image_language: "en,null" }));
    return json({ error: "Endpoint not found." }, 404);
  } catch (error) {
    return json({ error: "CineHub API request failed.", message: error.message }, 500);
  }
}

export default {
  fetch(request, env) {
    return handle(request, env);
  }
};
