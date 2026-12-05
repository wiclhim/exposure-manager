"""The shared gateway forwards only authenticated, read-only quote parameters."""
import importlib.util
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError

spec = importlib.util.spec_from_file_location("gateway", Path(__file__).parents[1] / "scripts/ngrok-quote-gateway.py")
gateway = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gateway)
requests = []


class FakeResponse:
    status = 200
    def read(self): return b'{"stockFlow":{"status":"ready"}}'
    def __iter__(self): return iter([b'data: {"stockFlow":{"status":"ready"}}\n', b'\n'])


class FakeConnection:
    def __init__(self, *args, **kwargs): pass
    def request(self, method, target): requests.append((method, target))
    def getresponse(self): return FakeResponse()
    def close(self): pass


gateway.HTTPConnection = FakeConnection
token = "x" * 43
server = gateway.start_gateway(8880, "https://test.ngrok-free.dev", "x" * 32, token)


def get(query, auth=True, origin=gateway.QUOTE_SITE, route="quotes"):
    headers = {"Origin": origin}
    if auth: headers["Authorization"] = "Bearer " + token
    request = Request(f"http://127.0.0.1:{server.server_port}/exposure-quotes/{route}?" + query, headers=headers)
    try:
        with urlopen(request, timeout=3) as response:
            return response.status, response.read()
    except HTTPError as error:
        return error.code, error.read()


try:
    assert get("symbols=00631L&flow=00631L&threshold=1000000")[0] == 200
    assert requests[-1] == ("GET", "/quotes?symbols=00631L&flow=00631L&threshold=1000000")
    assert get("symbols=00631L&flow=00631L", route="stream")[0] == 200
    assert get("symbols=00631L&flow=00631L&mode=xq", route="stream")[0] == 200
    assert requests[-1] == ("GET", "/stream?symbols=00631L&flow=00631L&mode=xq")
    assert get("symbols=00631L")[0] == 200, "existing quote clients still work"
    for query in ("symbols=00631L&flow=IX0001", "symbols=00631L&flow=0050", "symbols=00631L&threshold=1000000", "symbols=00631L&mode=xq", "symbols=00631L&flow=00631L&mode=lots", "symbols=00631L&flow=00631L&threshold=NaN", "symbols=00631L&flow=00631L&threshold=0", "symbols=00631L&flow=00631L&flow=00631L", "symbols=00631L&token=anything"):
        before=len(requests)
        assert get(query)[0] == 400, query
        assert len(requests) == before, "rejected input never reaches the brokerage relay"
    assert get("symbols=00631L&flow=00631L",auth=False)[0] == 401
    assert get("symbols=00631L&flow=00631L",origin="https://elsewhere.example")[0] == 403
finally:
    server.shutdown();server.server_close()
print("PASS: authenticated stock-flow quotes/SSE, unchanged legacy routes, strict parameters and Origin/token rejection")
