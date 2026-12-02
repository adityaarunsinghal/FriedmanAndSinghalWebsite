# Country address metadata

Country address formats, required components, and postal-code patterns are derived from Google's [Address Data Service](https://chromium-i18n.appspot.com/ssl-address/data), used by [libaddressinput](https://github.com/google/libaddressinput).

The data is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). This project extracts country-level rules and uses English country display names from `Intl.DisplayNames`. It does not send guest addresses to Google's metadata service.

The snapshot is stored in `src/address-rules.json`. The same rules generate `google-apps-script/AddressRules.gs` for server validation.
