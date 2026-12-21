// Native Keychain helper invoked by tasks-auth.js. Secrets arrive only through stdin.
import Foundation
import Security

let input = FileHandle.standardInput.readDataToEndOfFile()
guard let fields = (try? JSONSerialization.jsonObject(with: input)) as? [String: String],
      let clientId = fields["clientId"], !clientId.isEmpty,
      let refreshToken = fields["refreshToken"], !refreshToken.isEmpty else {
    exit(1)
}

let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "galicia-ops.google-tasks.oauth.testing",
    kSecAttrAccount as String: clientId
]
let secret = Data(refreshToken.utf8)
var status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: secret] as CFDictionary)
if status == errSecItemNotFound {
    var item = query
    item[kSecValueData as String] = secret
    item[kSecAttrLabel as String] = "Galicia Ops Google Tasks OAuth (Testing)"
    status = SecItemAdd(item as CFDictionary, nil)
}
exit(status == errSecSuccess ? 0 : 1)
