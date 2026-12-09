package uz.mazettofood.tv;
public final class TvApiEnvelopeTest {
  public static void main(String[] args) throws Exception {
    if (!TvApi.unwrapResponse("{\"success\":true,\"data\":{\"code\":\"023456\",\"pairingToken\":\"synthetic\"}}").getString("code").equals("023456")) throw new AssertionError("pair");
    if (!TvApi.unwrapResponse("{\"success\":true,\"data\":{\"status\":\"paired\",\"deviceToken\":\"synthetic\"}}").getString("status").equals("paired")) throw new AssertionError("claim");
    org.json.JSONObject board=TvApi.unwrapResponse("{\"success\":true,\"data\":{\"preparing\":[],\"ready\":[{\"id\":\"synthetic\",\"number\":\"89\"}],\"soundEnabled\":true}}");
    if (!board.getJSONArray("ready").getJSONObject(0).getString("number").equals("89") || !board.getBoolean("soundEnabled")) throw new AssertionError("board");
    for (String bad : new String[]{"{\"success\":false,\"data\":{}}", "{\"success\":true,\"data\":null}", "{\"data\":{}}"}) {
      try { TvApi.unwrapResponse(bad); throw new AssertionError("accepted malformed data"); } catch (Exception expected) {}
    }
    System.out.println("TV JSON envelope: 6 checks passed");
  }
}
