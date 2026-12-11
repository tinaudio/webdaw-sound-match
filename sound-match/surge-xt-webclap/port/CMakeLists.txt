# Surge XT as a WebCLAP bundle: module.wasm (DSP, CLAP entry) and ui/ui.wasm (the editor, with an engine of its own
# as the stand-in). Configure with emcmake, see scripts/build-surge-xt.sh. The bundle lands in web/surge-xt.wclap,
# next to the test host page.
#
# The engine (surge-common) and SurgeSynthProcessor build without Lua (no LuaJIT for wasm), MTS-ESP and OSC
# (patches/surge-*.patch).

cmake_minimum_required(VERSION 3.20)
project(surge-xt-134-webclap LANGUAGES C CXX)

if(NOT EMSCRIPTEN)
    message(FATAL_ERROR "Configure with emcmake (Emscripten toolchain)")
endif()

set(CMAKE_CXX_STANDARD 17) # Surge 1.3.4 static_asserts C++17 (globals.h)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

get_filename_component(KIT_ROOT "${CMAKE_CURRENT_LIST_DIR}/../.." ABSOLUTE)
set(EXT "${KIT_ROOT}/external")
set(SURGE "${EXT}/surge")
set(SURGE_LIBS "${SURGE}/libs")
set(BUNDLE "${CMAKE_BINARY_DIR}/web/surge-xt.wclap")
set(SURGE_VERSION "1.3.4")

# Every target (the libraries below too) is built with the kit's wasm flags (SIMD, wasm exceptions)
# -msse4.1: Surge takes its x86 SIMD path, as WASM SIMD
add_compile_options(-msimd128 -msse4.1 -fwasm-exceptions -fno-math-errno -fno-trapping-math
    $<$<COMPILE_LANGUAGE:CXX>:-fno-char8_t>)
# -msse4.1 defines __SSE__, so JUCE takes the Intel branch: no x86 inline asm on wasm
add_compile_definitions(JUCE_NO_INLINE_ASM=1)

# ---------------------------------------------------------------------------------------------------------------
# JUCE with the wasm platform layer

set(JUCE_WEBCLAP_PLUGIN_DEFINITIONS
    JucePlugin_Name="Surge XT"
    JucePlugin_Desc="Surge XT"
    JucePlugin_Manufacturer="Surge Synth Team"
    JucePlugin_VersionString="${SURGE_VERSION}"
    JucePlugin_IsSynth=1
    JucePlugin_WantsMidiInput=1
    JucePlugin_ProducesMidiOutput=1
    JucePlugin_IsMidiEffect=0
    JucePlugin_EditorRequiresKeyboardFocus=1)
include("${KIT_ROOT}/modules/juce_webclap/juce_webclap.cmake")

# ---------------------------------------------------------------------------------------------------------------
# Generated sources: version, the embedded shared resources (CMakeRC), the Lua preludes

set(GENERATED "${CMAKE_CURRENT_BINARY_DIR}/generated")

set(SURGE_BUILD_IS_RELEASE true)
set(SURGE_BUILD_HASH "f7b97c6")
set(GIT_COMMIT_HASH "f7b97c6")
set(GIT_BRANCH "release_xt_1.3.4")
set(SURGE_FULL_VERSION "${SURGE_VERSION}.webclap")
set(SURGE_MAJOR_VERSION 1)
set(SURGE_SUB_VERSION 3)
set(SURGE_RELEASE_VERSION 4)
set(SURGE_RELEASE_NUMBER 0)
set(SURGE_BUILD_FQDN "webclap")
set(SURGE_BUILD_ARCH "wasm32")
set(SURGE_BUILD_LOCATION "Local")
string(TIMESTAMP SURGE_BUILD_DATE "%Y-%m-%d")
string(TIMESTAMP SURGE_BUILD_TIME "%H:%M:%S")
string(TIMESTAMP SURGE_BUILD_YEAR "%Y")
set(CMAKE_INSTALL_PREFIX "/")
configure_file("${SURGE}/src/common/version.cpp.in" "${GENERATED}/version.cpp")

set(SURGE_SHARED_FILES
    "${SURGE}/resources/surge-shared/configuration.xml"
    "${SURGE}/resources/surge-shared/memoryWavetable.wt"
    "${SURGE}/resources/surge-shared/oscspecification.html"
    "${SURGE}/resources/surge-shared/paramdocumentation.xml"
    "${SURGE}/resources/surge-shared/README_UserArea.txt"
    "${SURGE}/resources/surge-shared/windows.wt")
add_custom_command(
    OUTPUT "${GENERATED}/SurgeSharedBinary.h" "${GENERATED}/SurgeSharedBinary.cpp"
    COMMAND python3 "${KIT_ROOT}/scripts/binary_data.py" "${GENERATED}" SurgeSharedBinary ${SURGE_SHARED_FILES}
    DEPENDS ${SURGE_SHARED_FILES} "${KIT_ROOT}/scripts/binary_data.py"
    VERBATIM)

set(LUA_PRELUDES surge_prelude.lua surge_prelude_test.lua)
add_custom_command(
    OUTPUT "${GENERATED}/LuaSources.cpp" "${GENERATED}/include/lua/LuaSources.h"
    COMMAND ${CMAKE_COMMAND} -P lua2cpp.cmake "${GENERATED}" LuaSources.cpp lua/LuaSources.h Surge::LuaSources
        ${LUA_PRELUDES}
    WORKING_DIRECTORY "${SURGE}/src/lua"
    DEPENDS "${SURGE}/src/lua/lua2cpp.cmake")

# ---------------------------------------------------------------------------------------------------------------
# Third-party libraries, as Surge's libs/ builds them

set(SST_INCLUDE_DIRECTORIES
    "${SURGE_LIBS}/sst/sst-cpputils/include"
    "${SURGE_LIBS}/sst/sst-basic-blocks/include"
    "${SURGE_LIBS}/sst/sst-filters/include"
    "${SURGE_LIBS}/sst/sst-filters/include-extras"
    "${SURGE_LIBS}/sst/sst-waveshapers/include"
    "${SURGE_LIBS}/sst/sst-effects/include"
    "${SURGE_LIBS}/sst/sst-plugininfra/include"
    "${SURGE_LIBS}/sst/sst-plugininfra/libs/tinyxml/include"
    "${SURGE_LIBS}/sst/sst-plugininfra/libs/strnatcmp"
    "${KIT_ROOT}/ports/sst-shim" # filesystem/import.h: ghc::filesystem
    "${EXT}/ghc-filesystem/include"
    "${EXT}/simde")

add_subdirectory("${SURGE_LIBS}/airwindows" airwindows EXCLUDE_FROM_ALL)
add_subdirectory("${SURGE_LIBS}/eurorack" eurorack EXCLUDE_FROM_ALL)
target_compile_options(airwindows PRIVATE -w)
target_compile_options(eurorack PRIVATE -w)

# libsamplerate: Twist and Nimbus resample through it in 1.3.4
set(BUILD_TESTING OFF CACHE BOOL "" FORCE)
set(LIBSAMPLERATE_EXAMPLES OFF CACHE BOOL "" FORCE)
set(LIBSAMPLERATE_INSTALL OFF CACHE BOOL "" FORCE)
set(HAVE_VISIBILITY 0 CACHE INTERNAL "")
add_subdirectory("${SURGE_LIBS}/libsamplerate" libsamplerate EXCLUDE_FROM_ALL)
target_compile_options(samplerate PRIVATE -w)

add_library(sqlite STATIC "${SURGE_LIBS}/sqlite-3.23.3/sqlite3.c")
target_include_directories(sqlite PUBLIC "${SURGE_LIBS}/sqlite-3.23.3")
target_compile_definitions(sqlite PRIVATE SQLITE_THREADSAFE=0 SQLITE_OMIT_LOAD_EXTENSION=1)
target_compile_options(sqlite PRIVATE -w)

add_library(pffft STATIC "${SURGE_LIBS}/pffft/pffft.c")
target_include_directories(pffft PUBLIC "${SURGE_LIBS}/pffft")
target_compile_definitions(pffft PRIVATE i386) # SSE path, as surge-xt-wclap/
target_compile_options(pffft PRIVATE -w)

add_library(surge-support STATIC
    "${KIT_ROOT}/ports/sst-shim/sst_plugininfra_wasm.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/sst_plugininfra_134.cpp"
    "${SURGE_LIBS}/sst/sst-plugininfra/libs/strnatcmp/strnatcmp.cpp"
    "${SURGE_LIBS}/sst/sst-plugininfra/libs/tinyxml/src/tinystr.cpp"
    "${SURGE_LIBS}/sst/sst-plugininfra/libs/tinyxml/src/tinyxml.cpp"
    "${SURGE_LIBS}/sst/sst-plugininfra/libs/tinyxml/src/tinyxmlerror.cpp"
    "${SURGE_LIBS}/sst/sst-plugininfra/libs/tinyxml/src/tinyxmlparser.cpp"
    "${SURGE_LIBS}/fmt/src/format.cc"
    "${GENERATED}/LuaSources.cpp"
    "${GENERATED}/SurgeSharedBinary.cpp")
target_include_directories(surge-support PUBLIC ${SST_INCLUDE_DIRECTORIES} "${GENERATED}/include" "${GENERATED}"
    "${SURGE_LIBS}/fmt/include")
target_include_directories(surge-support PRIVATE "${SURGE_LIBS}/sst/sst-plugininfra/libs/tinyxml/include/tinyxml")
target_compile_definitions(surge-support PUBLIC TIXML_USE_STL=1)
target_compile_options(surge-support PRIVATE -w)

# ---------------------------------------------------------------------------------------------------------------
# surge-common: the engine, its source list as upstream builds it

file(READ "${SURGE}/src/common/CMakeLists.txt" SURGE_COMMON_CMAKE)
string(REGEX MATCH "add_library\\(\\\${PROJECT_NAME}[^)]*\\)" SURGE_COMMON_BLOCK "${SURGE_COMMON_CMAKE}")
string(REGEX MATCHALL "[A-Za-z0-9_/]+\\.cpp" SURGE_COMMON_FILES "${SURGE_COMMON_BLOCK}")
set(SURGE_COMMON_SOURCES "${GENERATED}/version.cpp")
list(REMOVE_ITEM SURGE_COMMON_FILES version.cpp) # version.cpp.in, configured above
foreach(f IN LISTS SURGE_COMMON_FILES)
    list(APPEND SURGE_COMMON_SOURCES "${SURGE}/src/common/${f}")
endforeach()

set(SURGE_DEFINITIONS
    LINUX=1 # the desktop paths take the Linux branches, see the sst shim for where they point
    SURGE_COMPILE_BLOCK_SIZE=32
    SURGE_SKIP_ODDSOUND_MTS=1
    SURGE_WEBCLAP=1
    HAS_LUA=0
    SST_SIMD_OMIT_NATIVE_ALIASES=1
    EURORACK_CLOUDS_IS_CLOUDS=1
    SST_EFFECTS_EURORACK=1
    SURGE_XT_1X_WST=1
    JUCE_STRICT_REFCOUNTEDPOINTER=1
    HAS_JUCE=1
    SKIP_JUCE=0)

set(SURGE_COMMON_INCLUDE_DIRECTORIES
    "${SURGE}/src/common"
    "${SURGE}/src/common/dsp"
    "${SURGE}/src/common/dsp/effects"
    "${SURGE}/src/common/dsp/filters"
    "${SURGE}/src/common/dsp/modulators"
    "${SURGE}/src/common/dsp/oscillators"
    "${SURGE}/src/common/dsp/utilities"
    "${SURGE}/src/common/dsp/vembertech"
    "${SURGE}/src/platform"
    "${SURGE_LIBS}/tuning-library/include"
    "${SURGE_LIBS}/PEGTL/include")

add_library(surge-common STATIC ${SURGE_COMMON_SOURCES})
target_include_directories(surge-common PUBLIC ${SURGE_COMMON_INCLUDE_DIRECTORIES})
target_compile_definitions(surge-common PUBLIC ${SURGE_DEFINITIONS})
target_compile_options(surge-common PRIVATE -Wno-deprecated-declarations -Wno-multichar)
target_link_libraries(surge-common PUBLIC surge-support airwindows eurorack sqlite pffft samplerate
    juce_wasm) # 1.3.4 chowdsp effects use juce_dsp

# ---------------------------------------------------------------------------------------------------------------
# module.wasm: SurgeSynthProcessor as a CLAP plugin, without its editor (SURGE_HEADLESS). It links JUCE with GUI
# modules as the processor's headers include juce_audio_processors (PluginHostType, Colour) and juce_audio_formats
# (it reads audio files into wavetables); the linker keeps what it uses.

add_executable(module
    dsp_main.cpp
    "${SURGE}/src/surge-xt/SurgeSynthProcessor.cpp"
    "${KIT_ROOT}/modules/juce_webclap/juce_webclap_clap.cpp"
    "${KIT_ROOT}/modules/webclap/wasi_shim.cpp")

target_include_directories(module PRIVATE "${CMAKE_CURRENT_LIST_DIR}" "${SURGE}/src/surge-xt" "${EXT}/clap/include")
target_compile_definitions(module PRIVATE SURGE_HEADLESS=1)
target_compile_options(module PRIVATE -Wno-deprecated-declarations)
target_link_libraries(module PRIVATE surge-common juce_wasm_audio_formats)
target_link_options(module PRIVATE ${JUCE_WEBCLAP_DSP_LINK_OPTIONS})
set_target_properties(module PROPERTIES
    SUFFIX ".wasm"
    RUNTIME_OUTPUT_DIRECTORY "${BUNDLE}")

# ---------------------------------------------------------------------------------------------------------------
# ui.wasm: SurgeSynthEditor and its stand-in SurgeSynthProcessor, a full engine that never plays

# What upstream's surge-xt target embeds with juce_add_binary_data
file(GLOB SURGE_XT_BINARY_FILES
    "${SURGE}/resources/classic-skin-svgs/*.svg"
    "${SURGE}/resources/fonts/Lato*ttf"
    "${SURGE}/resources/fonts/IndieFlower.ttf"
    "${SURGE}/resources/fonts/FiraMono-Regular.ttf"
    "${SURGE}/resources/surge-xt/memory-skin.xml"
    "${SURGE}/resources/surge-xt/wtfile_icon.svg"
    "${SURGE}/resources/surge-xt/wtscript_icon.svg")
list(JOIN SURGE_XT_BINARY_FILES "\n" SURGE_XT_BINARY_LIST)
file(WRITE "${GENERATED}/surge-xt-binary.txt" "${SURGE_XT_BINARY_LIST}\n")

add_custom_command(
    OUTPUT "${GENERATED}/SurgeXTBinary.h" "${GENERATED}/SurgeXTBinary.cpp"
    COMMAND python3 "${KIT_ROOT}/scripts/binary_data.py" "${GENERATED}" SurgeXTBinary "@${GENERATED}/surge-xt-binary.txt"
    DEPENDS ${SURGE_XT_BINARY_FILES} "${KIT_ROOT}/scripts/binary_data.py"
    VERBATIM)

set(WEB_FONT_FILES "${EXT}/fonts/DejaVuSans.ttf" "${EXT}/fonts/DejaVuSans-Bold.ttf")
add_custom_command(
    OUTPUT "${GENERATED}/WebFonts.h" "${GENERATED}/WebFonts.cpp"
    COMMAND python3 "${KIT_ROOT}/scripts/binary_data.py" "${GENERATED}" WebFonts ${WEB_FONT_FILES}
    DEPENDS ${WEB_FONT_FILES} "${KIT_ROOT}/scripts/binary_data.py"
    VERBATIM)

# The editor's sources, as upstream's target_sources lists them. Left out: OSC (no sockets), the CLAP preset
# discovery (the kit wraps the processor), the Windows screen reader announcements.
file(READ "${SURGE}/src/surge-xt/CMakeLists.txt" SURGE_XT_CMAKE)
string(REGEX MATCH "target_sources\\(\\$\\{PROJECT_NAME\\} PRIVATE[^)]*\\)" SURGE_XT_BLOCK "${SURGE_XT_CMAKE}")
string(REGEX MATCHALL "[A-Za-z0-9_/]+\\.cpp" SURGE_XT_FILES "${SURGE_XT_BLOCK}")
list(REMOVE_ITEM SURGE_XT_FILES osc/OpenSoundControl.cpp SurgeCLAPPresetDiscovery.cpp)
set(SURGE_XT_SOURCES)
foreach(f IN LISTS SURGE_XT_FILES)
    list(APPEND SURGE_XT_SOURCES "${SURGE}/src/surge-xt/${f}")
endforeach()

add_executable(ui
    ui_main.cpp
    ${SURGE_XT_SOURCES}
    "${GENERATED}/SurgeXTBinary.cpp"
    "${GENERATED}/WebFonts.cpp"
    "${SURGE_LIBS}/oddsound-mts/MTS-ESP/Client/libMTSClient.cpp") # 1.3.4 tuning overlays call it unguarded

target_include_directories(ui PRIVATE "${CMAKE_CURRENT_LIST_DIR}" "${SURGE}/src/surge-xt" "${SURGE}/src/surge-xt/gui" "${GENERATED}"
    "${SURGE_LIBS}/oddsound-mts/MTS-ESP/Client")
target_compile_definitions(ui PRIVATE BUILD_IS_RELEASE=1 JUCE_ALLOW_STATIC_NULL_VARIABLES=0)
target_compile_options(ui PRIVATE -Wno-deprecated-declarations)
target_link_libraries(ui PRIVATE surge-common juce_wasm_keyboard juce_wasm_audio_formats)

# The factory data (patches, wavetables, skins, presets, tunings, impulse responses) is Surge's data folder, at
# /factory in Emscripten's filesystem (see the sst shim): files of the bundle (ui/factory/) that load when first read,
# see scripts/build-surge-xt.sh and the kit's webclap-ui-worker.js. The user's folder is /user, in memory.
set(UI_LINK_OPTIONS ${JUCE_WEBCLAP_UI_LINK_OPTIONS} -sINITIAL_MEMORY=128MB)
target_link_options(ui PRIVATE ${UI_LINK_OPTIONS})
set_target_properties(ui PROPERTIES
    SUFFIX ".js"
    RUNTIME_OUTPUT_DIRECTORY "${BUNDLE}/ui")
