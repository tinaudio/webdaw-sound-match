// The two sst-plugininfra paths Surge 1.3.4 asks for, older names of the shim's vendor folders (ports/sst-shim).

#include "filesystem/import.h"
#include "sst/plugininfra/paths.h"

namespace sst::plugininfra::paths
{
fs::path bestDocumentsFolderPathFor(const std::string &) { return fs::path{"/user"}; }

fs::path bestLibrarySharedFolderPathFor(const std::string &, bool userLevel)
{
    return userLevel ? fs::path{"/factory-local"} : fs::path{"/factory"};
}
} // namespace sst::plugininfra::paths
