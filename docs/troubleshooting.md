# Troubleshooting

Tested on one TV only (Samsung QE55Q65B, Tizen 6.5). See [compatibility](compatibility.md).

| Problem                                                            | What to try                                                                                                                                  |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| After an update, Home stays on the Samsung Home | Open BlankDeck once. The update stops its background service, and opening the app starts it again |
| After a TV restart, Home stays on the Samsung Home                 | Open BlankDeck once. This is a known limit                                                                                                   |
| Home does not return to BlankDeck from some apps or an HDMI source | Open BlankDeck from the TV's app list. With earlier builds of this code, Prime Video, the Samsung browser and HDMI sources did not return    |
| Home never returns to BlankDeck                                    | Open BlankDeck, check that the Watcher switch is on, open an app from BlankDeck and press Home                                               |
| You want the Samsung Home                                          | Use BlankDeck's Samsung Home button, or switch the Watcher off                                                                               |
| BlankDeck shows a notice about another launcher                    | Keep only one of BlankDeck and AeroTizen; delete the other on the TV, then restart                                                           |
| `preflight` fails                                                  | Read the failed line. Check Developer Mode, your computer's address in its settings, the TV address and the certificates (`blankdeck certs`) |
| `preflight` refuses your TV model                                  | Only the Q65B with Tizen 6.5 was tested. `--allow-untested` continues at your own risk                                                       |
| Installing an update fails                                         | Sign with the same certificates as the installed app. Do not remove the app until you have a backup and a package to go back to              |
| The phone cannot open the upload page                              | Use the same home network, type the address shown on the TV including `http://`, and reopen the page from Settings if 10 minutes have passed |
| Pictures or icons are missing after a restore                      | Backups do not include them. Add them again                                                                                                  |

Still stuck? Run `blankdeck logs export`, review the redacted ZIP, and open an issue. Never post certificates, backup
files, TV addresses or device identifiers. For a security problem, follow [Security](../SECURITY.md).
