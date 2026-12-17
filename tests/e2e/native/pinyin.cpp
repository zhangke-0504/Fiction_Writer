// Optional Windows x64 test addon for the Electron main thread. No global keyboard input.
// Resolve the four Node-API calls from the running Electron, without installing another SDK.
#include <windows.h>
#include <msctf.h>
#include <wrl/client.h>
#include <cstring>

using Microsoft::WRL::ComPtr;
using Env = struct napi_env__*;
using Val = struct napi_value__*;
using Info = struct napi_callback_info__*;
using Callback = Val (*)(Env, Info);

template <typename Fn>
static Fn node(const char* name) {
  return reinterpret_cast<Fn>(GetProcAddress(GetModuleHandleW(nullptr), name));
}

static Val result(Env env, const char* status) {
  Val value{};
  node<int (*)(Env, const char*, size_t, Val*)>("napi_create_string_utf8")(env, status,
                                                                           std::strlen(status), &value);
  return value;
}

static Val stroke(Env env, Info info) {
  Val key{};
  size_t count = 1;
  int vk = 0;
  if (node<int (*)(Env, Info, size_t*, Val*, Val*, void**)>("napi_get_cb_info")(env, info, &count, &key,
                                                                                nullptr, nullptr) ||
      !count || node<int (*)(Env, Val, int*)>("napi_get_value_int32")(env, key, &vk))
    return result(env, "missing key");
  if (vk && (vk < 'A' || vk > 'Z') && vk != VK_SPACE && vk != VK_ESCAPE)
    return result(env, "unsupported key");

  HWND focus = GetFocus();
  HWND window = GetAncestor(focus, GA_ROOT);
  if (!focus || GetWindowThreadProcessId(focus, nullptr) != GetCurrentThreadId() ||
      window != GetForegroundWindow())
    return result(env, "test window not in foreground");

  auto tsf = GetModuleHandleW(L"msctf.dll");
  if (!tsf) return result(env, "no text services");
  auto getThread = reinterpret_cast<decltype(&TF_GetThreadMgr)>(GetProcAddress(tsf, "TF_GetThreadMgr"));
  auto getProfiles = reinterpret_cast<decltype(&TF_CreateInputProcessorProfiles)>(
      GetProcAddress(tsf, "TF_CreateInputProcessorProfiles"));
  ComPtr<ITfThreadMgr> mgr;
  ComPtr<ITfInputProcessorProfiles> profiles;
  ComPtr<ITfInputProcessorProfileMgr> pm;
  ComPtr<ITfKeystrokeMgr> km;
  if (!getThread || !getProfiles || getThread(&mgr) != S_OK || !mgr || FAILED(mgr.As(&km)) ||
      getProfiles(&profiles) != S_OK || !profiles || FAILED(profiles.As(&pm)))
    return result(env, "no TSF manager");

  BOOL focused = FALSE;
  ComPtr<ITfDocumentMgr> doc;
  ComPtr<ITfContext> context;
  ComPtr<ITfContextView> view;
  HWND editor{};
  if (mgr->IsThreadFocus(&focused) != S_OK || !focused || mgr->GetFocus(&doc) != S_OK || !doc ||
      doc->GetTop(&context) != S_OK || !context || context->GetActiveView(&view) != S_OK || !view ||
      view->GetWnd(&editor) != S_OK || !editor || GetAncestor(editor, GA_ROOT) != window)
    return result(env, "no focused TSF document in test window");

  // Check the actual active profile. Never change input language or IME preferences.
  GUID cls{}, pinyin{};
  CLSIDFromString(L"{81D4E9C9-1D3B-41BC-9E6C-4B40BF79E35E}", &cls);
  CLSIDFromString(L"{FA550B04-5AD7-411F-A5AC-CA038EC515D7}", &pinyin);
  TF_INPUTPROCESSORPROFILE active{};
  if (pm->GetActiveProfile(GUID_TFCAT_TIP_KEYBOARD, &active) != S_OK || active.clsid != cls ||
      active.guidProfile != pinyin)
    return result(env, "Microsoft Pinyin is not active");
  if (!vk) return result(env, "ready");

  const LPARAM down = 1 | (MapVirtualKeyW(vk, MAPVK_VK_TO_VSC) << 16);
  const LPARAM up = down | 0xc0000000;
  BOOL accepts = FALSE, consumed = FALSE;
  if (km->TestKeyDown(vk, down, &accepts) != S_OK || !accepts ||
      km->KeyDown(vk, down, &consumed) != S_OK || !consumed)
    return result(env, "Microsoft Pinyin did not consume the key");
  if (km->TestKeyUp(vk, up, &accepts) == S_OK && accepts) km->KeyUp(vk, up, &consumed);
  return result(env, "consumed");
}

extern "C" __declspec(dllexport) Val napi_register_module_v1(Env env, Val) {
  Val fn{};
  node<int (*)(Env, const char*, size_t, Callback, void*, Val*)>("napi_create_function")(
      env, "stroke", 6, stroke, nullptr, &fn);
  return fn;
}
