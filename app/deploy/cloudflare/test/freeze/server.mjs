const started = Date.now()
Bun.serve({
  port: 3000,
  hostname: "0.0.0.0",
  fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname === "/api/embed/site-check") {
      const origin = request.headers.get("origin")
      return Response.json(
        { allowed: origin === "https://staging.example", color: null },
        { headers: { "access-control-allow-origin": origin ?? "*" } }
      )
    }
    return new Response(`api ${started}`)
  },
})
Bun.serve({
  port: 3001,
  hostname: "0.0.0.0",
  fetch: () => new Response(`web ${started}`),
})
